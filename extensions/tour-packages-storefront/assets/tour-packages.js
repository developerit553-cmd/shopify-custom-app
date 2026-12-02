(() => {
  const createElement = (tagName, className, text) => {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };

  const formatPrice = (amount, currencyCode) =>
    new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: currencyCode,
    }).format(amount);

  const getSafeImageUrl = (value) => {
    if (typeof value !== "string") return null;

    try {
      const url = new URL(value);
      return url.protocol === "https:" ? url.toString() : null;
    } catch {
      return null;
    }
  };

  const getSafeProductUrl = (value) => {
    if (typeof value !== "string") return null;

    try {
      const url = new URL(value, window.location.origin);
      return url.protocol === "https:" ? url.toString() : null;
    } catch {
      return null;
    }
  };

  const validProxyUrl = (path) => {
    if (!path || !path.startsWith("/") || path.startsWith("//")) return null;

    const url = new URL(path, window.location.origin);
    return url.origin === window.location.origin ? url.toString() : null;
  };

  const renderDetailsDialog = (tourPackage, currencyCode) => {
    const dialog = createElement("dialog", "tour-packages__dialog");
    dialog.id = `tour-package-details-${tourPackage.id}`;
    dialog.setAttribute("aria-labelledby", `${dialog.id}-title`);

    const heading = createElement(
      "h3",
      "tour-packages__dialog-heading",
      tourPackage.name,
    );
    heading.id = `${dialog.id}-title`;

    const closeButton = createElement(
      "button",
      "tour-packages__close",
      "Close",
    );
    closeButton.type = "button";
    closeButton.addEventListener("click", () => dialog.close());

    dialog.append(closeButton, heading);
    if (tourPackage.description) {
      dialog.append(
        createElement(
          "p",
          "tour-packages__description",
          tourPackage.description,
        ),
      );
    }

    dialog.append(
      createElement(
        "p",
        "tour-packages__detail",
        `Price: ${formatPrice(tourPackage.price, currencyCode)}`,
      ),
      createElement(
        "p",
        "tour-packages__detail",
        `Districts: ${tourPackage.districts.join(", ")}`,
      ),
      createElement(
        "p",
        "tour-packages__detail",
        `Destinations: ${tourPackage.destinations.join(", ")}`,
      ),
      createElement(
        "p",
        "tour-packages__detail",
        `${tourPackage.days} ${
          tourPackage.days === 1 ? "day" : "days"
        }${
          tourPackage.nights == null
            ? ""
            : ` / ${tourPackage.nights} ${
                tourPackage.nights === 1 ? "night" : "nights"
              }`
        }`,
      ),
    );

    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });

    return dialog;
  };

  const renderPackage = (tourPackage, currencyCode) => {
    const card = createElement("article", "tour-packages__card");

    const imageUrl = getSafeImageUrl(tourPackage.imageUrl);
    if (imageUrl) {
      const image = createElement("img", "tour-packages__image");
      image.src = imageUrl;
      image.alt = tourPackage.name;
      image.loading = "lazy";
      card.append(image);
    }

    const content = createElement("div", "tour-packages__content");
    content.append(
      createElement("h3", "tour-packages__name", tourPackage.name),
      createElement(
        "p",
        "tour-packages__price",
        formatPrice(tourPackage.price, currencyCode),
      ),
      createElement(
        "p",
        "tour-packages__locations",
        tourPackage.districts.join(", "),
      ),
      createElement(
        "p",
        "tour-packages__locations",
        tourPackage.destinations.join(", "),
      ),
      createElement(
        "p",
        "tour-packages__duration",
        `${tourPackage.days} ${
          tourPackage.days === 1 ? "day" : "days"
        }${
          tourPackage.nights == null
            ? ""
            : ` / ${tourPackage.nights} ${
                tourPackage.nights === 1 ? "night" : "nights"
              }`
        }`,
      ),
    );

    if (tourPackage.originalPrice != null) {
      const originalPrice = createElement(
        "p",
        "tour-packages__original-price",
        formatPrice(tourPackage.originalPrice, currencyCode),
      );
      originalPrice.setAttribute("aria-label", "Original price");
      content.insertBefore(originalPrice, content.children[2]);
    }

    const dialog = renderDetailsDialog(tourPackage, currencyCode);
    const detailsLink = createElement(
      "a",
      "tour-packages__details-link",
      "View Details",
    );
    const productUrl = getSafeProductUrl(tourPackage.productUrl);
    if (productUrl) {
      detailsLink.href = productUrl;
    } else {
      detailsLink.href = `#${dialog.id}`;
      detailsLink.addEventListener("click", (event) => {
        event.preventDefault();
        dialog.showModal();
      });
    }

    content.append(detailsLink);
    card.append(content, dialog);
    return card;
  };

  const initializeBlock = async (block) => {
    if (block.dataset.loaded === "true") return;
    block.dataset.loaded = "true";

    const status = block.querySelector("[data-status]");
    const grid = block.querySelector("[data-packages]");
    const proxyUrl = validProxyUrl(block.dataset.proxyPath);
    if (!proxyUrl) {
      status.textContent = "The tour package App Proxy path is invalid.";
      status.setAttribute("role", "alert");
      return;
    }

    try {
      const response = await fetch(proxyUrl, {
        headers: { Accept: "application/json" },
        credentials: "same-origin",
      });
      if (!response.ok) {
        throw new Error(`Could not load packages (HTTP ${response.status}).`);
      }

      const data = await response.json();
      if (!Array.isArray(data.packages) || !/^[A-Z]{3}$/.test(data.currencyCode)) {
        throw new Error("The tour package response was invalid.");
      }

      if (data.packages.length === 0) {
        status.textContent = "No active tour packages are available right now.";
        return;
      }

      const fragment = document.createDocumentFragment();
      for (const tourPackage of data.packages) {
        fragment.append(renderPackage(tourPackage, data.currencyCode));
      }
      grid.replaceChildren(fragment);
      grid.hidden = false;
      status.hidden = true;
    } catch (error) {
      status.textContent =
        error instanceof Error
          ? error.message
          : "Tour packages could not be loaded. Please try again.";
      status.setAttribute("role", "alert");

      const retryButton = createElement(
        "button",
        "tour-packages__retry",
        "Try again",
      );
      retryButton.type = "button";
      retryButton.addEventListener("click", () => {
        block.dataset.loaded = "false";
        status.hidden = false;
        status.setAttribute("role", "status");
        status.textContent = "Loading tour packages…";
        retryButton.remove();
        initializeBlock(block);
      });
      block.append(retryButton);
    }
  };

  const initializeBlocks = (root = document) => {
    root.querySelectorAll("[data-tour-packages]").forEach(initializeBlock);
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => initializeBlocks());
  } else {
    initializeBlocks();
  }

  document.addEventListener("shopify:section:load", (event) => {
    initializeBlocks(event.target);
  });
})();

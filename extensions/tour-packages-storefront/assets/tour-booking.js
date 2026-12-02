(() => {
  const localDate = () => {
    const now = new Date();
    const offset = now.getTimezoneOffset() * 60_000;
    return new Date(now.getTime() - offset).toISOString().slice(0, 10);
  };

  const validProxyUrl = (path) => {
    if (!path || !path.startsWith("/") || path.startsWith("//")) return null;

    const url = new URL(path, window.location.origin);
    return url.origin === window.location.origin ? url.toString() : null;
  };

  const initializeForm = (form) => {
    if (form.dataset.initialized === "true") return;
    form.dataset.initialized = "true";

    const dateInput = form.querySelector('[name="bookingDate"]');
    const timeInput = form.querySelector('[name="bookingTime"]');
    const personsInput = form.querySelector('[name="persons"]');
    const destinationInput = form.querySelector('[name="destination"]');
    const status = form.querySelector("[data-booking-status]");
    const totalPrice = form.querySelector("[data-total-price]");
    const submitButton = form.querySelector('[type="submit"]');
    const unitPriceInMinorUnits = Number(form.dataset.unitPrice);
    const currencyCode = form.dataset.currency;
    const proxyUrl = validProxyUrl(form.dataset.proxyPath);

    dateInput.min = localDate();

    const updateTotal = () => {
      const persons = Number(personsInput.value);
      const total = unitPriceInMinorUnits * persons;
      if (
        Number.isSafeInteger(persons) &&
        persons > 0 &&
        Number.isSafeInteger(total) &&
        /^[A-Z]{3}$/.test(currencyCode)
      ) {
        totalPrice.textContent = new Intl.NumberFormat(undefined, {
          style: "currency",
          currency: currencyCode,
        }).format(total / 100);
      } else {
        totalPrice.textContent = "Enter a valid person count";
      }
    };

    personsInput.addEventListener("input", updateTotal);
    updateTotal();

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      status.textContent = "";
      if (!form.reportValidity()) return;
      if (!proxyUrl) {
        status.textContent = "The booking service path is invalid.";
        return;
      }
      if (!/^\d+$/.test(form.dataset.variantId || "")) {
        status.textContent = "The Shopify product variant is unavailable.";
        return;
      }

      const persons = Number(personsInput.value);
      const input = {
        packageId: form.dataset.packageId,
        productId: form.dataset.productId,
        destination: destinationInput?.value || "",
        bookingDate: dateInput.value,
        bookingTime: timeInput.value,
        persons,
      };

      submitButton.disabled = true;
      submitButton.textContent = "Validating booking…";
      try {
        const validationResponse = await fetch(proxyUrl, {
          method: "POST",
          credentials: "same-origin",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify(input),
        });
        let validation;
        try {
          validation = await validationResponse.json();
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
          throw new Error(
            `The booking service returned an invalid response (HTTP ${validationResponse.status}). Verify that the app proxy points to /api/storefront/tour-packages.`,
          );
        }

        const validationError =
          typeof validation?.error === "string" ? validation.error : null;
        if (!validationResponse.ok) {
          throw new Error(
            validationError ||
              `Booking validation failed (HTTP ${validationResponse.status}).`,
          );
        }
        if (!validation?.booking) {
          throw new Error(
            validationError ||
              "The booking service did not return validated booking details.",
          );
        }

        const root = window.Shopify?.routes?.root || "/";
        const cartResponse = await fetch(`${root}cart/add.js`, {
          method: "POST",
          credentials: "same-origin",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            items: [
              {
                id: Number(form.dataset.variantId),
                quantity: validation.booking.persons,
                properties: {
                  Destination: validation.booking.destination,
                  "Booking Date": validation.booking.bookingDate,
                  "Booking Time": validation.booking.bookingTime,
                  "Number of Persons": String(validation.booking.persons),
                  "_Tour Package ID": input.packageId,
                },
              },
            ],
          }),
        });
        const cartResult = await cartResponse.json().catch(() => ({}));
        if (!cartResponse.ok) {
          throw new Error(
            cartResult.description ||
              cartResult.message ||
              "Shopify could not add this booking to the cart.",
          );
        }

        window.location.assign(`${root}cart`);
      } catch (error) {
        status.textContent =
          error instanceof Error
            ? error.message
            : "This booking could not be added. Please try again.";
        submitButton.disabled = false;
        submitButton.textContent = "Add booking to cart";
      }
    });
  };

  const initializeForms = (root = document) => {
    root.querySelectorAll("[data-tour-booking-form]").forEach(initializeForm);
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => initializeForms());
  } else {
    initializeForms();
  }

  document.addEventListener("shopify:section:load", (event) => {
    initializeForms(event.target);
  });
})();

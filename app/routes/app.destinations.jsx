import { useState } from "react";
import { Form, redirect, useActionData, useLoaderData } from "react-router";
import prisma from "../db.server";
import { authenticate } from "../shopify.server";

const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

const CREATE_STAGED_UPLOAD = `#graphql
  mutation CreateDestinationImageUpload($input: [StagedUploadInput!]!) {
    stagedUploadsCreate(input: $input) {
      stagedTargets {
        url
        resourceUrl
        parameters {
          name
          value
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const CREATE_FILE = `#graphql
  mutation CreateDestinationImage($files: [FileCreateInput!]!) {
    fileCreate(files: $files) {
      files {
        id
        fileStatus
        alt
        ... on MediaImage {
          image {
            url
            altText
          }
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const LOAD_IMAGES = `#graphql
  query DestinationImages($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on MediaImage {
        id
        fileStatus
        image {
          url
          altText
        }
      }
    }
  }
`;

async function graphqlData(admin, query, variables) {
  const response = await admin.graphql(query, { variables });
  const result = await response.json();

  if (!response.ok || result.errors?.length) {
    throw new Response(
      result.errors?.map((error) => error.message).join(", ") ||
        "Shopify could not complete the image request.",
      { status: 502 },
    );
  }

  return result.data;
}

async function uploadDestinationImage(admin, file, alt) {
  const filename = file.name.replace(/[^\w.-]/g, "_").slice(0, 120);
  const stagedData = await graphqlData(admin, CREATE_STAGED_UPLOAD, {
    input: [
      {
        filename,
        mimeType: file.type,
        fileSize: String(file.size),
        httpMethod: "POST",
        resource: "IMAGE",
      },
    ],
  });
  const stagedPayload = stagedData.stagedUploadsCreate;

  if (stagedPayload.userErrors.length) {
    return {
      error: stagedPayload.userErrors.map((error) => error.message).join(", "),
    };
  }

  const target = stagedPayload.stagedTargets[0];
  if (!target) {
    throw new Response("Shopify did not return an image upload target.", {
      status: 502,
    });
  }

  const uploadData = new FormData();
  for (const parameter of target.parameters) {
    uploadData.append(parameter.name, parameter.value);
  }
  uploadData.append("file", file, filename);

  const uploadResponse = await fetch(target.url, {
    method: "POST",
    body: uploadData,
  });
  if (!uploadResponse.ok) {
    throw new Response("The image could not be uploaded to Shopify Files.", {
      status: 502,
    });
  }

  const fileData = await graphqlData(admin, CREATE_FILE, {
    files: [
      {
        originalSource: target.resourceUrl,
        alt,
        contentType: "IMAGE",
      },
    ],
  });
  const filePayload = fileData.fileCreate;

  if (filePayload.userErrors.length) {
    return {
      error: filePayload.userErrors.map((error) => error.message).join(", "),
    };
  }

  const createdFile = filePayload.files[0];
  if (!createdFile?.id) {
    throw new Response("Shopify did not create the destination image.", {
      status: 502,
    });
  }

  return { imageFileId: createdFile.id };
}

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const url = new URL(request.url);
  const query = url.searchParams.get("q")?.trim().slice(0, 100) || "";
  const requestedStatus = url.searchParams.get("status");
  const status =
    requestedStatus === "ACTIVE" || requestedStatus === "INACTIVE"
      ? requestedStatus
      : "";
  const requestedDistrictId = url.searchParams.get("districtId") || "";

  const districts = await prisma.district.findMany({
    where: { shop: session.shop },
    orderBy: [{ name: "asc" }],
    select: { id: true, name: true, isActive: true },
  });
  const districtFilter = districts.some(
    (district) => district.id === requestedDistrictId,
  )
    ? requestedDistrictId
    : "";

  const destinations = await prisma.destination.findMany({
    where: {
      shop: session.shop,
      ...(query
        ? {
            OR: [
              { name: { contains: query } },
              { description: { contains: query } },
            ],
          }
        : {}),
      ...(districtFilter ? { districtId: districtFilter } : {}),
      ...(status === "ACTIVE"
        ? { isActive: true }
        : status === "INACTIVE"
          ? { isActive: false }
          : {}),
    },
    include: {
      district: { select: { id: true, name: true } },
    },
    orderBy: [{ updatedAt: "desc" }, { name: "asc" }],
  });

  const imageIds = destinations
    .map((destination) => destination.imageFileId)
    .filter(Boolean);
  let imageUrls = {};

  if (imageIds.length) {
    const imageData = await graphqlData(admin, LOAD_IMAGES, { ids: imageIds });
    imageUrls = Object.fromEntries(
      imageData.nodes
        .filter((image) => image?.id && image.image?.url)
        .map((image) => [image.id, image.image.url]),
    );
  }

  return {
    destinations: destinations.map((destination) => ({
      ...destination,
      imageUrl: destination.imageFileId
        ? imageUrls[destination.imageFileId] || null
        : null,
    })),
    districts,
    filters: { query, status, districtId: districtFilter },
  };
};

export const action = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = formData.get("intent");
  const destinationId = formData.get("destinationId");
  const url = new URL(request.url);

  if (intent === "delete") {
    if (typeof destinationId !== "string" || !destinationId) {
      return { error: "Select a destination to delete." };
    }

    const tourPackageCount = await prisma.tourPackageDestination.count({
      where: { destinationId, shop: session.shop },
    });
    if (tourPackageCount > 0) {
      return {
        error: "This destination can't be deleted while tour packages are assigned to it.",
      };
    }

    const result = await prisma.destination.deleteMany({
      where: { id: destinationId, shop: session.shop },
    });
    if (result.count === 0) {
      return { error: "Destination not found." };
    }

    return redirect(`/app/destinations${url.search}`);
  }

  if (intent !== "create" && intent !== "update") {
    return { error: "Choose a valid destination action." };
  }

  const name = formData.get("name");
  const description = formData.get("description");
  const districtId = formData.get("districtId");
  const status = formData.get("status");
  const image = formData.get("image");

  if (typeof name !== "string" || !name.trim()) {
    return { error: "Destination name is required." };
  }
  if (name.trim().length > 120) {
    return { error: "Destination name must be 120 characters or fewer." };
  }
  if (typeof description !== "string" || description.length > 2000) {
    return {
      error: "Destination description must be 2,000 characters or fewer.",
    };
  }
  if (typeof districtId !== "string" || !districtId) {
    return { error: "Select a district for this destination." };
  }
  if (status !== "ACTIVE" && status !== "INACTIVE") {
    return { error: "Choose Active or Inactive for the destination status." };
  }

  const district = await prisma.district.findFirst({
    where: { id: districtId, shop: session.shop },
    select: { id: true },
  });
  if (!district) {
    return { error: "Select a valid district belonging to this shop." };
  }

  const file =
    image && typeof image !== "string" && image.size > 0 ? image : null;
  if (file && !IMAGE_TYPES.has(file.type)) {
    return { error: "Use a JPG, PNG, WebP, or GIF image." };
  }
  if (file && file.size > IMAGE_MAX_BYTES) {
    return { error: "Destination images must be 5 MB or smaller." };
  }

  let existingDestination = null;
  if (intent === "update") {
    if (typeof destinationId !== "string" || !destinationId) {
      return { error: "Select a destination to update." };
    }
    existingDestination = await prisma.destination.findFirst({
      where: { id: destinationId, shop: session.shop },
    });
    if (!existingDestination) {
      return { error: "Destination not found." };
    }
  }

  let imageFileId = existingDestination?.imageFileId ?? null;
  if (file) {
    const uploadResult = await uploadDestinationImage(
      admin,
      file,
      name.trim(),
    );
    if (uploadResult.error) {
      return { error: uploadResult.error };
    }
    imageFileId = uploadResult.imageFileId;
  }

  const destinationData = {
    name: name.trim(),
    description: description.trim() || null,
    districtId,
    imageFileId,
    isActive: status === "ACTIVE",
  };

  if (intent === "create") {
    await prisma.destination.create({
      data: { ...destinationData, shop: session.shop },
    });
  } else {
    const result = await prisma.destination.updateMany({
      where: { id: existingDestination.id, shop: session.shop },
      data: destinationData,
    });
    if (result.count === 0) {
      return { error: "Destination not found." };
    }
  }

  return redirect(`/app/destinations${url.search}`);
};

export default function Destinations() {
  const { destinations, districts, filters } = useLoaderData();
  const actionData = useActionData();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [formValues, setFormValues] = useState({
    name: "",
    description: "",
    districtId: "",
    status: "ACTIVE",
  });

  const openCreateForm = () => {
    setEditing(null);
    setFormValues({
      name: "",
      description: "",
      districtId: districts[0]?.id || "",
      status: "ACTIVE",
    });
    setFormOpen(true);
  };

  const openEditForm = (destination) => {
    setEditing(destination);
    setFormValues({
      name: destination.name,
      description: destination.description || "",
      districtId: destination.districtId,
      status: destination.isActive ? "ACTIVE" : "INACTIVE",
    });
    setFormOpen(true);
  };

  const closeForm = () => {
    setEditing(null);
    setFormOpen(false);
  };

  const updateFormField = (field) => (event) => {
    const target = event?.currentTarget;
    if (!target) return;

    const value = target.value;
    setFormValues((values) => ({ ...values, [field]: value }));
  };

  return (
    <s-page heading="Destinations" inlineSize="large">
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={openCreateForm}
        disabled={districts.length === 0}
      >
        Add Destination
      </s-button>

      <s-section heading="Destination directory">
        <s-paragraph>
          Manage destinations and assign each one to a district.
        </s-paragraph>

        {actionData?.error && (
          <s-banner heading="Destination action failed" tone="critical">
            {actionData.error}
          </s-banner>
        )}

        {!districts.length && (
          <s-banner heading="Add a district first" tone="info">
            Destinations must belong to a district. Create a district before
            adding destinations.
          </s-banner>
        )}

        <Form method="get" role="search">
          <s-grid
            gridTemplateColumns="minmax(220px, 1fr) minmax(180px, 220px) minmax(160px, 200px) auto auto"
            gap="base"
            alignItems="end"
          >
            <s-text-field
              label="Search destinations"
              labelAccessibilityVisibility="exclusive"
              name="q"
              placeholder="Search by name or description"
              value={filters.query}
            />
            <s-select
              label="District"
              name="districtId"
              value={filters.districtId}
            >
              <s-option value="">All districts</s-option>
              {districts.map((district) => (
                <s-option key={district.id} value={district.id}>
                  {district.name}
                </s-option>
              ))}
            </s-select>
            <s-select label="Status" name="status" value={filters.status}>
              <s-option value="">All statuses</s-option>
              <s-option value="ACTIVE">Active</s-option>
              <s-option value="INACTIVE">Inactive</s-option>
            </s-select>
            <s-button type="submit">Search</s-button>
            <s-link href="/app/destinations">Clear</s-link>
          </s-grid>
        </Form>

        {formOpen && (
          <s-section
            heading={editing ? "Edit destination" : "Add destination"}
            padding="base"
          >
            <Form method="post" encType="multipart/form-data">
              <input
                type="hidden"
                name="intent"
                value={editing ? "update" : "create"}
              />
              {editing && (
                <input
                  type="hidden"
                  name="destinationId"
                  value={editing.id}
                />
              )}
              <s-stack direction="block" gap="base">
                <s-text-field
                  label="Destination name"
                  name="name"
                  value={formValues.name}
                  onChange={updateFormField("name")}
                  maxLength={120}
                  required
                />
                <s-text-area
                  label="Description"
                  name="description"
                  value={formValues.description}
                  onChange={updateFormField("description")}
                  rows={4}
                  maxLength={2000}
                />
                <s-select
                  label="District"
                  name="districtId"
                  value={formValues.districtId}
                  onChange={updateFormField("districtId")}
                  required
                >
                  <s-option value="">Select a district</s-option>
                  {districts.map((district) => (
                    <s-option key={district.id} value={district.id}>
                      {district.name}
                      {district.isActive ? "" : " (Inactive)"}
                    </s-option>
                  ))}
                </s-select>
                <s-select
                  label="Status"
                  name="status"
                  value={formValues.status}
                  onChange={updateFormField("status")}
                >
                  <s-option value="ACTIVE">Active</s-option>
                  <s-option value="INACTIVE">Inactive</s-option>
                </s-select>
                {editing?.imageUrl && (
                  <s-stack direction="inline" gap="base" alignItems="center">
                    <s-thumbnail
                      src={editing.imageUrl}
                      alt={`${editing.name} destination`}
                      size="large"
                    />
                    <s-paragraph>
                      Current image. Choose a new image below to replace it.
                    </s-paragraph>
                  </s-stack>
                )}
                <s-drop-zone
                  label="Destination image (JPG, PNG, WebP, or GIF; up to 5 MB)"
                  name="image"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                />
                <s-stack direction="inline" gap="base">
                  <s-button type="submit" variant="primary">
                    {editing ? "Save changes" : "Create destination"}
                  </s-button>
                  <s-button type="button" onClick={closeForm}>
                    Cancel
                  </s-button>
                </s-stack>
              </s-stack>
            </Form>
          </s-section>
        )}

        {destinations.length ? (
          <s-table variant="auto">
            <s-table-header-row>
              <s-table-header listSlot="primary">Destination</s-table-header>
              <s-table-header listSlot="labeled">District</s-table-header>
              <s-table-header listSlot="labeled">Description</s-table-header>
              <s-table-header listSlot="labeled">Status</s-table-header>
              <s-table-header listSlot="labeled">Actions</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {destinations.map((destination) => (
                <s-table-row key={destination.id}>
                  <s-table-cell>
                    <s-stack direction="inline" gap="base" alignItems="center">
                      {destination.imageUrl && (
                        <s-thumbnail
                          src={destination.imageUrl}
                          alt={`${destination.name} destination`}
                          size="small"
                        />
                      )}
                      <s-text type="strong">{destination.name}</s-text>
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>{destination.district.name}</s-table-cell>
                  <s-table-cell>
                    {destination.description || "—"}
                  </s-table-cell>
                  <s-table-cell>
                    <s-badge
                      tone={destination.isActive ? "success" : "warning"}
                    >
                      {destination.isActive ? "Active" : "Inactive"}
                    </s-badge>
                  </s-table-cell>
                  <s-table-cell>
                    <s-stack direction="inline" gap="base">
                      <s-button
                        type="button"
                        variant="tertiary"
                        onClick={() => openEditForm(destination)}
                      >
                        Edit
                      </s-button>
                      <Form method="post">
                        <input type="hidden" name="intent" value="delete" />
                        <input
                          type="hidden"
                          name="destinationId"
                          value={destination.id}
                        />
                        <s-button
                          type="submit"
                          tone="critical"
                          onClick={(event) => {
                            if (
                              !window.confirm(
                                `Delete the destination "${destination.name}"?`,
                              )
                            ) {
                              event.preventDefault();
                            }
                          }}
                        >
                          Delete
                        </s-button>
                      </Form>
                    </s-stack>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        ) : (
          <s-banner heading="No destinations found" tone="info">
            {filters.query || filters.status || filters.districtId
              ? "Try changing or clearing your filters."
              : "Add your first destination to begin building your travel catalog."}
          </s-banner>
        )}
      </s-section>
    </s-page>
  );
}

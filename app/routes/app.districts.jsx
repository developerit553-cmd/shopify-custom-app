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
  mutation CreateDistrictImageUpload($input: [StagedUploadInput!]!) {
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
  mutation CreateDistrictImage($files: [FileCreateInput!]!) {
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
  query DistrictImages($ids: [ID!]!) {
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

async function uploadDistrictImage(admin, file, alt) {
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
    throw new Response("Shopify did not create the district image.", {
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

  const districts = await prisma.district.findMany({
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
      ...(status === "ACTIVE"
        ? { isActive: true }
        : status === "INACTIVE"
          ? { isActive: false }
          : {}),
    },
    orderBy: [{ updatedAt: "desc" }, { name: "asc" }],
  });

  const imageIds = districts
    .map((district) => district.imageFileId)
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
    districts: districts.map((district) => ({
      ...district,
      imageUrl: district.imageFileId
        ? imageUrls[district.imageFileId] || null
        : null,
    })),
    filters: { query, status },
  };
};

export const action = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = formData.get("intent");
  const districtId = formData.get("districtId");
  const url = new URL(request.url);

  if (intent === "delete") {
    if (typeof districtId !== "string" || !districtId) {
      return { error: "Select a district to delete." };
    }

    const destinationCount = await prisma.destination.count({
      where: { districtId, shop: session.shop },
    });
    if (destinationCount > 0) {
      return {
        error: "This district can't be deleted while destinations are assigned to it.",
      };
    }

    const tourPackageCount = await prisma.tourPackageDistrict.count({
      where: { districtId, shop: session.shop },
    });
    if (tourPackageCount > 0) {
      return {
        error: "This district can't be deleted while tour packages are assigned to it.",
      };
    }

    const result = await prisma.district.deleteMany({
      where: { id: districtId, shop: session.shop },
    });
    if (result.count === 0) {
      return { error: "District not found." };
    }

    return redirect(`/app/districts${url.search}`);
  }

  if (intent !== "create" && intent !== "update") {
    return { error: "Choose a valid district action." };
  }

  const name = formData.get("name");
  const description = formData.get("description");
  const status = formData.get("status");
  const image = formData.get("image");

  if (typeof name !== "string" || !name.trim()) {
    return { error: "District name is required." };
  }
  if (name.trim().length > 120) {
    return { error: "District name must be 120 characters or fewer." };
  }
  if (typeof description !== "string" || description.length > 2000) {
    return { error: "District description must be 2,000 characters or fewer." };
  }
  if (status !== "ACTIVE" && status !== "INACTIVE") {
    return { error: "Choose Active or Inactive for the district status." };
  }

  const file =
    image && typeof image !== "string" && image.size > 0 ? image : null;
  if (file && !IMAGE_TYPES.has(file.type)) {
    return { error: "Use a JPG, PNG, WebP, or GIF image." };
  }
  if (file && file.size > IMAGE_MAX_BYTES) {
    return { error: "District images must be 5 MB or smaller." };
  }

  let existingDistrict = null;
  if (intent === "update") {
    if (typeof districtId !== "string" || !districtId) {
      return { error: "Select a district to update." };
    }
    existingDistrict = await prisma.district.findFirst({
      where: { id: districtId, shop: session.shop },
    });
    if (!existingDistrict) {
      return { error: "District not found." };
    }
  }

  let imageFileId = existingDistrict?.imageFileId ?? null;
  if (file) {
    const uploadResult = await uploadDistrictImage(admin, file, name.trim());
    if (uploadResult.error) {
      return { error: uploadResult.error };
    }
    imageFileId = uploadResult.imageFileId;
  }

  const districtData = {
    name: name.trim(),
    description: description.trim() || null,
    imageFileId,
    isActive: status === "ACTIVE",
  };

  if (intent === "create") {
    await prisma.district.create({
      data: { ...districtData, shop: session.shop },
    });
  } else {
    const result = await prisma.district.updateMany({
      where: { id: existingDistrict.id, shop: session.shop },
      data: districtData,
    });
    if (result.count === 0) {
      return { error: "District not found." };
    }
  }

  return redirect(`/app/districts${url.search}`);
};

export default function Districts() {
  const { districts, filters } = useLoaderData();
  const actionData = useActionData();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [formValues, setFormValues] = useState({
    name: "",
    description: "",
    status: "ACTIVE",
  });

  const openCreateForm = () => {
    setEditing(null);
    setFormValues({ name: "", description: "", status: "ACTIVE" });
    setFormOpen(true);
  };

  const openEditForm = (district) => {
    setEditing(district);
    setFormValues({
      name: district.name,
      description: district.description || "",
      status: district.isActive ? "ACTIVE" : "INACTIVE",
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
    <s-page heading="Districts" inlineSize="large">
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={openCreateForm}
      >
        Add District
      </s-button>

      <s-section heading="District directory">
        <s-paragraph>
          Manage the regions used by your destinations and tour packages.
        </s-paragraph>

        {actionData?.error && (
          <s-banner heading="District action failed" tone="critical">
            {actionData.error}
          </s-banner>
        )}

        <Form method="get" role="search">
          <s-grid
            gridTemplateColumns="minmax(220px, 1fr) minmax(160px, 220px) auto auto"
            gap="base"
            alignItems="end"
          >
            <s-text-field
              label="Search districts"
              labelAccessibilityVisibility="exclusive"
              name="q"
              placeholder="Search by name or description"
              value={filters.query}
            />
            <s-select label="Status" name="status" value={filters.status}>
              <s-option value="">All statuses</s-option>
              <s-option value="ACTIVE">Active</s-option>
              <s-option value="INACTIVE">Inactive</s-option>
            </s-select>
            <s-button type="submit">Search</s-button>
            <s-link href="/app/districts">Clear</s-link>
          </s-grid>
        </Form>

        {formOpen && (
          <s-section
            heading={editing ? "Edit district" : "Add district"}
            padding="base"
          >
            <Form method="post" encType="multipart/form-data">
              <input
                type="hidden"
                name="intent"
                value={editing ? "update" : "create"}
              />
              {editing && (
                <input type="hidden" name="districtId" value={editing.id} />
              )}
              <s-stack direction="block" gap="base">
                <s-text-field
                  label="District name"
                  name="name"
                  value={formValues.name}
                  onChange={updateFormField("name")}
                  maxLength={120}
                  required
                />
                <s-text-area
                  label="District description"
                  name="description"
                  value={formValues.description}
                  onChange={updateFormField("description")}
                  rows={4}
                  maxLength={2000}
                />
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
                      alt={`${editing.name} district`}
                      size="large"
                    />
                    <s-paragraph>
                      Current image. Choose a new image below to replace it.
                    </s-paragraph>
                  </s-stack>
                )}
                <s-drop-zone
                  label="District image (JPG, PNG, WebP, or GIF; up to 5 MB)"
                  name="image"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                />
                <s-stack direction="inline" gap="base">
                  <s-button type="submit" variant="primary">
                    {editing ? "Save changes" : "Create district"}
                  </s-button>
                  <s-button type="button" onClick={closeForm}>
                    Cancel
                  </s-button>
                </s-stack>
              </s-stack>
            </Form>
          </s-section>
        )}

        {districts.length ? (
          <s-table variant="auto">
            <s-table-header-row>
              <s-table-header listSlot="primary">District</s-table-header>
              <s-table-header listSlot="labeled">Description</s-table-header>
              <s-table-header listSlot="labeled">Status</s-table-header>
              <s-table-header listSlot="labeled">Actions</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {districts.map((district) => (
                <s-table-row key={district.id}>
                  <s-table-cell>
                    <s-stack direction="inline" gap="base" alignItems="center">
                      {district.imageUrl && (
                        <s-thumbnail
                          src={district.imageUrl}
                          alt={`${district.name} district`}
                          size="small"
                        />
                      )}
                      <s-text type="strong">{district.name}</s-text>
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>
                    {district.description || "—"}
                  </s-table-cell>
                  <s-table-cell>
                    <s-badge tone={district.isActive ? "success" : "warning"}>
                      {district.isActive ? "Active" : "Inactive"}
                    </s-badge>
                  </s-table-cell>
                  <s-table-cell>
                    <s-stack direction="inline" gap="base">
                      <s-button
                        type="button"
                        variant="tertiary"
                        onClick={() => openEditForm(district)}
                      >
                        Edit
                      </s-button>
                      <Form method="post">
                        <input type="hidden" name="intent" value="delete" />
                        <input
                          type="hidden"
                          name="districtId"
                          value={district.id}
                        />
                        <s-button
                          type="submit"
                          tone="critical"
                          onClick={(event) => {
                            if (
                              !window.confirm(
                                `Delete the district "${district.name}"?`,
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
          <s-banner heading="No districts found" tone="info">
            {filters.query || filters.status
              ? "Try changing or clearing your filters."
              : "Add your first district to start organizing travel destinations."}
          </s-banner>
        )}
      </s-section>
    </s-page>
  );
}

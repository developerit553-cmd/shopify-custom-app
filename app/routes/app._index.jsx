import { boundary } from "@shopify/shopify-app-react-router/server";

export default function Index() {
  return (
    <s-page heading="Travel dashboard" inlineSize="large">
      <s-section heading="Welcome to your travel workspace">
        <s-paragraph>
          Plan and manage the places, packages, and bookings that make up your
          travel business. Choose a section to get started.
        </s-paragraph>
      </s-section>

      <s-section heading="Travel management">
        <s-grid
          gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))"
          gap="base"
        >
          <s-box
            padding="base"
            borderWidth="base"
            borderRadius="base"
            background="subdued"
          >
            <s-stack direction="block" gap="base">
              <s-heading>Districts</s-heading>
              <s-paragraph>
                Organize the regions your tours and destinations belong to.
              </s-paragraph>
              <s-link href="/app/districts">View districts</s-link>
            </s-stack>
          </s-box>
          <s-box
            padding="base"
            borderWidth="base"
            borderRadius="base"
            background="subdued"
          >
            <s-stack direction="block" gap="base">
              <s-heading>Destinations</s-heading>
              <s-paragraph>
                Showcase the places travelers can discover and visit.
              </s-paragraph>
              <s-link href="/app/destinations">View destinations</s-link>
            </s-stack>
          </s-box>
          <s-box
            padding="base"
            borderWidth="base"
            borderRadius="base"
            background="subdued"
          >
            <s-stack direction="block" gap="base">
              <s-heading>Tour packages</s-heading>
              <s-paragraph>
                Bring destinations together into complete travel experiences.
              </s-paragraph>
              <s-link href="/app/tour-packages">View tour packages</s-link>
            </s-stack>
          </s-box>
          <s-box
            padding="base"
            borderWidth="base"
            borderRadius="base"
            background="subdued"
          >
            <s-stack direction="block" gap="base">
              <s-heading>Bookings</s-heading>
              <s-paragraph>
                Keep track of traveler reservations and upcoming trips.
              </s-paragraph>
              <s-link href="/app/bookings">View bookings</s-link>
            </s-stack>
          </s-box>
        </s-grid>
      </s-section>

      <s-section heading="Getting started">
        <s-banner heading="Your dashboard is ready" tone="info">
          This is the starting layout for your travel management system. Travel
          records and booking activity will appear here after data management is
          added.
        </s-banner>
      </s-section>
    </s-page>
  );
}

export const headers = (headersArgs) => {
  return boundary.headers(headersArgs);
};

const guides = Object.freeze({
  source: {
    label: "Source",
    purpose: "Holds the code that makes up the application. Its folders give each kind of code a clear home.",
    example: "An application keeps its features and shared code under src.",
    avoid: "Putting project notes or generated files here.",
  },
  features: {
    label: "Features",
    purpose: "Holds the separate parts of the product. Each feature groups code for one user need.",
    example: "A shop keeps checkout and order history as separate features.",
    avoid: "Mixing code for several user needs in one feature.",
  },
  feature: {
    label: "Feature",
    purpose: "Groups the code for one user need. Its layers keep the work easy to follow.",
    example: "An orders feature contains screens and rules for managing orders.",
    avoid: "Adding code that belongs to another feature.",
  },
  domain: {
    label: "Domain",
    purpose: "Holds the rules and important ideas of the feature. This code explains what the product allows.",
    example: "Check if an order can be cancelled.",
    avoid: "Reading a screen or database directly here.",
  },
  application: {
    label: "Application",
    purpose: "Carries out the steps a user asks the feature to perform. It calls the domain rules and connects the needed work.",
    example: "Load an order, check whether it can be cancelled, then save the change.",
    avoid: "Putting screen layout or database details here.",
  },
  infrastructure: {
    label: "Infrastructure",
    purpose: "Connects the feature to outside services and stored data. It handles the details of talking to them.",
    example: "Save an order through the database client.",
    avoid: "Deciding product rules here.",
  },
  ui: {
    label: "UI",
    purpose: "Shows the feature to people and responds to their actions. It turns user input into requests for the application.",
    example: "Show an order summary with a cancel button.",
    avoid: "Putting order rules inside a screen component.",
  },
  composition: {
    label: "Composition",
    purpose: "Connects the parts of the application when it starts. It sets up shared services and routes.",
    example: "Connect the order screen to the order-saving service.",
    avoid: "Putting feature rules or screen details here.",
  },
  shared: {
    label: "Shared",
    purpose: "Holds small pieces used by more than one part of the application. Keep each piece useful across those parts.",
    example: "Share a date formatter used by several features.",
    avoid: "Moving feature-specific code here just to reuse it later.",
  },
  assets: {
    label: "Assets",
    purpose: "Holds files used by the application, such as images and fonts.",
    example: "Keep the shop logo image here.",
    avoid: "Putting source code or project notes here.",
  },
  entrypoint: {
    label: "Entrypoint",
    purpose: "Starts the application and hands control to its setup code.",
    example: "Load the root app component when the page opens.",
    avoid: "Adding feature behavior here.",
  },
  "public-api": {
    label: "Public API",
    purpose: "Lists the parts of a feature that other features may use. It keeps those connections clear.",
    example: "Export the order lookup used by the account feature.",
    avoid: "Exporting every internal helper.",
  },
  packages: {
    label: "Packages",
    purpose: "Holds separately managed pieces of the project. Each package can have its own purpose and setup.",
    example: "Keep a shared date library in its own package.",
    avoid: "Putting ordinary feature code here without a package boundary.",
  },
  tests: {
    label: "Tests",
    purpose: "Holds checks that help confirm the project works as expected.",
    example: "Check that an order cannot be cancelled after it ships.",
    avoid: "Putting application code here.",
  },
  state: {
    label: "State",
    purpose: "Holds values the application keeps while people use it. Place each value near the part that owns it.",
    example: "Keep the selected order filter for the orders screen.",
    avoid: "Storing the same value separately in several places.",
  },
});

const unknownGuide = Object.freeze({
  label: "Other",
  purpose: "This folder has a project-specific role.",
  example: "Ask the team where this code belongs.",
  avoid: "Putting unrelated code here.",
});

export function getRoleGuide(role) {
  return typeof role === "string" && Object.hasOwn(guides, role) ? guides[role] : unknownGuide;
}

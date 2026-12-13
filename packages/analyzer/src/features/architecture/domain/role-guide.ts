const guides = Object.freeze({
  "server-modules": {
    label: "Server modules",
    purpose: "Groups the business areas of the server. Each module has its own rules and a public entry for other modules.",
    example: "Give orders and billing separate modules so each can evolve independently.",
    avoid: "Putting unrelated business logic in a single shared service.",
  },
  "server-module": {
    label: "Server module",
    purpose: "Owns one business area. Its layers separate business rules, use cases, request handling and connections to outside systems.",
    example: "An orders module can check whether an order is valid, save it and return a confirmation.",
    avoid: "Reaching into another module’s private files. Call its public entry instead.",
  },
  "server-port": {
    label: "Port",
    purpose: "Defines the operations a module offers or needs. The business code depends on this contract.",
    example: "An order repository port can ask for save and find operations without choosing a database.",
    avoid: "Putting database queries or framework types in the contract.",
  },
  "server-adapter": {
    label: "Adapter",
    purpose: "Connects a module to a concrete system through a port. The implementation can change while the business contract stays stable.",
    example: "A PostgreSQL adapter saves orders using the repository contract. A test can use an in-memory implementation.",
    avoid: "Deciding business rules inside integration code.",
  },
  presentation: {
    label: "Presentation",
    purpose: "Translates incoming requests into calls to the module’s use cases and turns the results into responses.",
    example: "A handler reads the order ID, calls the order lookup and returns a response.",
    avoid: "Putting pricing rules or SQL queries in a request handler.",
  },
  public: {
    label: "Public module entry",
    purpose: "Defines what the rest of the server can call in this module.",
    example: "Expose an order lookup function so billing can request an order by ID.",
    avoid: "Exporting internal storage or HTTP setup just to make imports shorter.",
  },
  "http-registration": {
    label: "HTTP registration",
    purpose: "Connects a module’s routes to the HTTP server. The module must be selected under HTTP in Runtime.",
    example: "Register the handler that answers a request for a single order.",
    avoid: "Mixing route registration with the module’s public business exports.",
  },
  "app-bootstrap": {
    label: "Startup",
    purpose: "Starts a server process and hands control to the functions that assemble its parts.",
    example: "Read startup settings, build the HTTP server and start listening for requests.",
    avoid: "Running business logic while the server is starting.",
  },
  "app-assembly": {
    label: "Server assembly",
    purpose: "Connects modules and services so that the server can start handling work.",
    example: "Pass a repository adapter to the orders module when building the application.",
    avoid: "Embedding business decisions in setup functions.",
  },
  "app-plugins": {
    label: "Server plugins",
    purpose: "Groups reusable runtime integrations that the server can register during setup.",
    example: "Register a plugin to add shared response headers to requests.",
    avoid: "Hiding module-specific order or billing behavior inside a shared plugin.",
  },
  "server-fastify": {
    label: "HTTP factory",
    purpose: "Creates the Fastify server and connects the routes and plugins selected in HTTP settings.",
    example: "Register the orders routes and the rate limit before accepting requests.",
    avoid: "Starting a second listener when constructing a server for a test.",
  },
  "server-schedule": {
    label: "Job registration",
    purpose: "Connects a timer to each module function chosen in Schedule settings.",
    example: "Call the inventory refresh function every minute.",
    avoid: "Putting the work itself inside the timer setup.",
  },
  "server-workers": {
    label: "Worker registration",
    purpose: "Connects queue consumers to module functions using the selected queue adapter.",
    example: "Listen for order confirmations and call the function that sends receipts.",
    avoid: "Making message handling depend on private files of another module.",
  },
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

export function getRoleGuide(role: string): { label: string; purpose: string; example: string; avoid: string } {
  return typeof role === "string" && Object.hasOwn(guides, role) ? guides[role as keyof typeof guides] : unknownGuide;
}

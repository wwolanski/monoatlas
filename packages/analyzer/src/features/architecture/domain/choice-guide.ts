const guides: Record<string, string> = Object.freeze({
  "backend-integration": "Connect a feature to a server. An orders screen can then load an order or send a cancellation request.",
  "client-state": "Use this when a feature needs to remember business information across screens, such as the items in a cart. It keeps that information with the feature.",
  "global-state": "Use this for information shared across the whole app, such as the signed-in user or selected workspace. It gives app-wide state one clear home.",
  "global-styles": "Use this to organize the app's shared styles, such as its reset and theme colors. It describes where those styles live.",
  "ports-and-adapters": "Use this when application work should describe what it needs while separate code handles databases or web services. For example, an order action can request saving without knowing which database does it.",
  "server-cache": "Keep a copy of recently loaded order details so the app can reuse them. The backend connection supplies fresh data when needed.",
  "ui-state": "Let parts of one screen share information. Selecting an order in a list can update the details shown beside it.",
  "workflow-state": "Use this when a feature has a multi-step process that needs to keep its progress, such as preparing an order for shipment. It gives that process a place to live.",

  "api-contracts": "When a server response already looks like your order, keep the translation near the request. If one response feeds several screens, a shared conversion keeps server field names out of each screen.",
  "api-operations": "A few requests are easy to scan together. As the list grows, separating reads from writes makes it easier to find the requests that can change an order.",
  "cache-invalidation": "After cancelling an order, which saved copies need fresh data? Update one cache close to the request, or send an event when several parts of the app need to react.",
  "global-state-access": "Switching workspaces can reset several values at once. A named action keeps those changes together. Direct updates are simpler when each value changes on its own.",
  "global-state-binding": "Reading a shared store directly gives a screen fewer steps. A named hook lets several screens ask for the active workspace without knowing how it is stored.",
  "global-state-engine": "The app shell might only need to share a workspace selection. React can do that. Consider a separate store when many screens need independent updates or the project already has a store.",
  "global-state-selectors": "A selector derives a value such as the active workspace name. Keep a few beside the data. A separate folder makes a growing set easier to find across screens.",
  "global-state-subscriptions": "A screen can read an account summary together or listen to the name and avatar separately. Separate reads make the exact inputs of each screen clear.",
  "global-style-organization": "A short set of shared styles is easy to review in one file. Split it when changes to the reset, colors and typography often happen independently.",
  "http-client": "Features that use the same sign-in and retry rules can share one request client. Separate clients help when different services need different connection settings.",
  "ports-and-adapters-layout": "A port describes what a feature offers or needs. An adapter connects it to real code. Split incoming requests from outgoing calls when the direction gets hard to see.",
  "server-cache-library": "Choose whether to manage cached data yourself or adopt a shared library. A library gives queries a common pattern and adds a dependency the team must maintain.",
  "state-access": "A named action can update a cart item and its total together. Direct updates keep individual changes short when no other values need to stay in sync.",
  "state-binding": "A screen can read a draft directly from its store. Reusable hooks add a place to share that reading logic when several screens show the same draft.",
  "state-engine": "A cart can outlive a single screen. Reuse an existing store if it already manages that lifetime, or choose a supported engine to give each cart its own store.",
  "state-selectors": "A selector calculates values such as an order total. Keep a small calculation near its data, or group related calculations when several screens reuse them.",
  "state-subscriptions": "An order summary might need both status and total. Read a selected snapshot when they belong together, or use separate reads to make each dependency explicit.",
  "ui-hooks": "A presentation hook collects reusable behavior, such as opening and closing an order filter. This architecture gives those hooks a fixed location so components can find them.",
  "ui-local-state": "A menu can remember whether it is open inside a component. Allow state in presentation hooks when more than one component needs the same behavior.",
  "ui-model": "A screen model prepares values for display. Keep it close to a single component, or give models a folder when an order list and a detail panel share the same preparation.",
  "ui-model-formatters": "Keep a date formatter near its only use. A shared folder helps several models display prices, dates and quantities consistently.",
  "ui-model-mappers": "A mapper converts an order record into rows for a screen. Keep it near one model, or group conversions when several views use the same input.",
  "ui-state-access": "Selecting an order may also open a panel and clear the last error. One named action can coordinate those updates. A direct update suits an independent value.",
  "ui-state-actions": "A few changes such as selecting an order can live beside the screen state. Group actions when the list of interactions becomes hard to scan.",
  "ui-state-binding": "An order panel can subscribe directly to a store. A named hook hides the details and gives several panels one way to read the selected order.",
  "ui-state-engine": "An order list and its detail panel can share a selection through React. Choose a separate store if more components need to subscribe to individual values.",
  "ui-state-selectors": "A selector can find the selected order in a list. A small screen can keep it near the state. A folder helps when several components share many such lookups.",
  "ui-state-subscriptions": "A panel can read its open state and selected order together. Separate reads make sense when different components use those values independently.",
  "use-case-organization": "A use case is one task, such as cancelling an order. Keep a short list together. Separate lookups and changes when people need to see which tasks can alter data.",
  "workflow-engine": "An order may move from packed to shipped or back to packing. A small sequence can use ordinary functions. An explicit state machine makes branching steps and retries easier to trace.",
});

const optionGuides: Record<string, Record<string, string>> = Object.freeze({
  "ports-and-adapters-layout": {
    flat: "Keep order request contracts together in one folder and their implementations together in another.",
    directional: "Split order request contracts and their implementations into folders for incoming and outgoing work.",
  },
  "use-case-organization": {
    flat: "Keep all order actions together in one folder.",
    "read-write": "Group order lookups separately from actions that change orders.",
  },
  "http-client": {
    shared: "Keep the web request client in a shared app folder for features to use.",
    feature: "Give each feature that talks to a backend its own request client.",
  },
  "api-operations": {
    flat: "Keep order lookups and updates together beside the feature's request gateway.",
    "read-write": "Place order lookups separately from updates and cache refresh work.",
  },
  "api-contracts": {
    colocated: "Keep order request and response types beside the action that uses them.",
    dto: "Group order request and response types, and their conversions, in separate folders.",
  },
  "state-selectors": {
    colocated: "Keep the order summary's selected values beside the state they come from.",
    directory: "Group the order summary's selected values in a selectors folder within the feature.",
  },
  "cache-invalidation": {
    colocated: "Keep the steps for refreshing order data beside the code that caches it.",
    events: "Use app events to tell the cache when order data needs refreshing.",
  },
  "server-cache-library": {
    none: "Keep the order cache folders and connections without adding a managed cache library or generated cache files.",
    "tanstack-query": "Use TanStack Query v5 for order queries and mutations, with request options in the backend layer and React bindings in the UI layer.",
  },
  "state-engine": {
    custom: "Use a store implementation your project supplies for order state.",
    zustand: "Use Zustand v5 with a separate store instance for each order feature instance and separate React subscriptions.",
  },
  "state-binding": {
    direct: "Let screens read order state directly from its store.",
    hooks: "Give screens named hooks for reading order state from its store.",
  },
  "state-access": {
    actions: "Have order updates go through named actions, such as cancelOrder.",
    direct: "Let code that uses the order store make changes through the store's own update API.",
  },
  "ui-state-engine": {
    react: "Use a React reducer and context to hold shared order screen state and provide named hooks for reading it.",
    custom: "Use a store implementation your project supplies for shared order screen state.",
    zustand: "Use Zustand v5 with a separate store instance for each order feature instance and separate React subscriptions.",
  },
  "ui-state-binding": {
    direct: "Let order screen components read shared screen state directly.",
    hooks: "Give order screen components named hooks for reading shared screen state.",
  },
  "ui-state-access": {
    actions: "Have changes to shared order screen state go through named actions, such as selectOrder.",
    direct: "Let code that uses shared order screen state make changes through the store's own update API.",
  },
  "ui-state-selectors": {
    colocated: "Keep the selected order details beside the shared screen state they come from.",
    directory: "Group selected order details in a selectors folder within the feature.",
  },
  "ui-state-actions": {
    colocated: "Keep named actions, such as selectOrder, beside the shared screen state they change.",
    directory: "Group named actions for shared screen state in an actions folder within the feature.",
  },
  "workflow-engine": {
    custom: "Use process code your project supplies to track order preparation steps.",
    xstate: "Use XState v5 to define order preparation steps and run a separate process instance for each order.",
  },
  "ui-hooks": {
    directory: "Keep reusable screen behavior, such as order filter handling, in the feature's hooks folder.",
  },
  "ui-model": {
    colocated: "Keep the values and transformations used by an order screen beside its components.",
    directory: "Group presentation values and transformations in the feature's model folder.",
  },
  "ui-model-mappers": {
    colocated: "Keep each order-to-screen conversion beside the model it prepares.",
    directory: "Group order-to-screen conversions in the feature's model mappers folder.",
  },
  "ui-model-formatters": {
    colocated: "Keep each display formatter, such as an order date formatter, beside the model that uses it.",
    directory: "Group display formatters, such as an order date formatter, in the feature's model formatters folder.",
  },
  "state-subscriptions": {
    selected: "Have each screen ask for the order state values it needs, such as status or total.",
    atomic: "Have each screen read order state values separately, such as status and total in distinct reads.",
  },
  "ui-state-subscriptions": {
    selected: "Have each screen ask for the shared screen values it needs, such as the selected order.",
    atomic: "Have each screen read shared screen values separately, such as the selected order and open panel state.",
  },
  "global-state-engine": {
    react: "Use a React reducer and context to hold shared app state and provide named hooks for reading it.",
    custom: "Use a store implementation your project supplies for shared app state.",
    zustand: "Use Zustand v5 with an app-level provider and separate React subscriptions for shared app state.",
  },
  "global-state-selectors": {
    colocated: "Keep selected app values, such as the active workspace name, beside the state they come from.",
    directory: "Group selected app values, such as the active workspace name, in the app selectors folder.",
  },
  "global-state-binding": {
    direct: "Let app screens read shared app state directly.",
    hooks: "Give app screens named hooks for reading shared app state.",
  },
  "global-state-access": {
    actions: "Have changes to shared app state go through named actions, such as selectWorkspace.",
    direct: "Let code that uses shared app state make changes through the store's own update API.",
  },
  "global-state-subscriptions": {
    selected: "Have each app screen ask for the shared values it needs, such as the active workspace.",
    atomic: "Have each app screen read shared values separately, such as workspace name and user name in distinct reads.",
  },
  "ui-local-state": {
    components: "Keep ordinary screen state, such as an open order menu, inside screen components.",
    "components-and-hooks": "Keep ordinary screen state in components or in reusable screen hooks, such as an order filter hook.",
  },
  "global-style-organization": {
    "single-file": "Keep shared app styles together in the global styles file.",
    split: "Use the global styles file to load shared style files grouped by purpose.",
  },
});

export function getChoiceGuide(id: string): string | undefined {
  return Object.hasOwn(guides, id) ? guides[id] : undefined;
}

export function getChoiceOptionGuide(id: string, value: string): string {
  return optionGuides[id]?.[value];
}

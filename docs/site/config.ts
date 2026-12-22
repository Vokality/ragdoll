export const site = {
  title: "Lumen",
  description:
    "Download Lumen for macOS, Windows or Linux. Choose a character, set up chat, connect services and build interactive extensions.",
  base: "/ragdoll/",
  origin: "https://vokality.github.io",
  repository: "https://github.com/Vokality/ragdoll",
  footer: "Lumen is powered by Ragdoll. Released under the MIT license.",
};

export const navigation = [
  {
    title: "Start here",
    items: [
      { title: "Introduction", path: "" },
      { title: "Getting started", path: "getting-started.html" },
      { title: "How to use Lumen", path: "using-lumen.html" },
      { title: "Troubleshooting", path: "troubleshooting.html" },
    ],
  },
  {
    title: "MCP connections",
    items: [
      { title: "Connect a service", path: "mcp/" },
      { title: "Authentication and access", path: "mcp/authentication.html" },
    ],
  },
  {
    title: "Extension development",
    items: [
      { title: "Overview", path: "extensions/" },
      {
        title: "Your first extension",
        path: "extensions/first-extension.html",
      },
      {
        title: "Cards and host capabilities",
        path: "extensions/cards-and-host.html",
      },
      {
        title: "Working inside the conversation",
        path: "extensions/conversation.html",
      },
      {
        title: "Testing and distribution",
        path: "extensions/distribution.html",
      },
    ],
  },
];

export const characters = [
  { name: "Pixel", id: "pixel" },
  { name: "Milo", id: "milo" },
  { name: "Zia", id: "zia" },
  { name: "Dr. Pip", id: "pip" },
  { name: "Maple", id: "maple" },
] as const;

export const home = {
  tagline:
    "Lumen is a desktop AI assistant. Plan a picnic, check the forecast and tick off your packing list in one conversation.",
  features: [
    {
      title: "Everyday tools",
      details:
        "Sketch on Canvas, review flash cards, save notes or start a focus timer. Follow web search results back to their sources.",
      path: "using-lumen.html#features-included-with-lumen",
      label: "Explore the tools",
    },
    {
      title: "Daily companions",
      details:
        "Track habits, grow a garden and see today’s tasks and weather in your briefing. Choose which companions to keep.",
      path: "using-lumen.html#optional-companions",
      label: "Set up companions",
    },
    {
      title: "MCP connections",
      details:
        "Connect a service with OAuth or a token. Decide which connections Lumen can use when you ask for help.",
      path: "mcp/",
      label: "Connect a service",
    },
    {
      title: "Extension development",
      details:
        "Build a tool or an interactive card with Ragdoll. Use typed signals for connectivity, power and window focus.",
      path: "extensions/",
      label: "Build an extension",
    },
  ],
};

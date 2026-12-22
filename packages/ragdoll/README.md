# @vokality/ragdoll

An animated character framework with facial expressions, head poses, and themes. Built with React and Canvas 2D.

## Installation

```bash
bun add @vokality/ragdoll
```

## Quick start

```tsx
import { useState } from "react";
import {
  RagdollCharacter,
  CharacterController,
  getDefaultTheme,
} from "@vokality/ragdoll";

function App() {
  const [controller, setController] = useState<CharacterController | null>(
    null,
  );

  return (
    <RagdollCharacter
      onControllerReady={setController}
      onEventSubscriberError={console.error}
      theme={getDefaultTheme()}
      variant="human"
    />
  );
}
```

## Features

- Facial expressions: smile, frown, laugh, angry, sad, surprise, confusion, thinking
- Actions: wink, talk, nod, and shake animations that move the head, torso, and arms
- Head pose: yaw and pitch control with smooth transitions
- Five illustrated characters with animated eyes, brows, mouths, and head gestures
- Themes: default, robot, alien, monochrome (or create your own)
- Idle animations: breathing, blinking, glances, and a gentle sway with swinging arms

## Architecture & DDD

Controllers, geometry, themes, and variants are UI-free TypeScript. The canvas renderer reads the mixed expression, pose, and idle state on each frame. Switching themes preserves the controller. Switching characters creates a fresh controller and paints the new portrait on the same canvas before the next frame.

## API

### RagdollCharacter

The component draws a transparent, responsive canvas. Set `still` to render a thumbnail without an animation loop. Use `idle={false}` to pause autonomous movement while keeping explicit expressions available; the body settles to rest over 0.8 seconds. The optional `onControllerReady` callback exposes the controller for that variant. Reduced motion disables idle movement while keeping requested gestures available.

```tsx
<RagdollCharacter
  onControllerReady={(ctrl) => setController(ctrl)}
  onEventSubscriberError={console.error}
  theme={theme}
  variant="human"
/>
```

### CharacterController

Controls the character's state and animations.

```tsx
// Facial expressions
controller.setMood("smile", 0.3); // duration in seconds
controller.setMood("thinking");

// Actions
controller.triggerAction("nod", 0.8);
controller.triggerAction("talk");
controller.clearAction();

// Head pose (radians)
controller.setHeadPose({ yaw: 0.2, pitch: -0.1 }, 0.5);

// Theme
controller.setTheme("robot");

// Cleanup (destroys plugins and drops event subscribers)
controller.destroy();
```

#### State events

Every controller owns a `StateManager` + `EventBus`. Subscribe to state transitions without polling:

```ts
const unsubscribe = controller.getEventBus().subscribe((event) => {
  if (event.type === "moodChanged") {
    console.log("Mood updated", event.mood);
  }
});

// Later
unsubscribe();
```

Use the bus for UI updates, logging, or analytics layers that sit outside the domain model.

## Extension points

### Themes

```tsx
import { getTheme, getDefaultTheme, getAllThemes } from "@vokality/ragdoll";

// Get a specific theme
const robotTheme = getTheme("robot");

// Get all available themes
const themes = getAllThemes();

// Available themes: 'default', 'robot', 'alien', 'monochrome'
```

Themes merge with variant color overrides at runtime, so domain logic never needs to know about presentation-specific palettes.

### Variants

```ts
import { getVariant, registerVariant } from "@vokality/ragdoll";

registerVariant({
  id: "scientist",
  name: "Scientist",
  dimensions: {/* overrides */},
  colorOverrides: { hair: { light: "#eee", mid: "#ccc", dark: "#999" } },
});

const variant = getVariant("scientist");
```

Variants choose a body kind, hair, outfit, proportions, and color overrides. Set `colorOverrides.themeId` to limit a palette to one theme. The human illustration is the default for custom variants.

| ID | Character |
| --- | --- |
| `robot` | Pixel, a robot with a heart display |
| `human` | Milo, a man in a yellow hoodie (default) |
| `woman` | Zia, a woman with twin puffs and a star clip |
| `einstein` | Dr. Pip, an original scientist using the existing saved ID |
| `red-panda` | Maple, a red panda with a striped tail |

Use `builtInVariants` from `@vokality/ragdoll/variants` to read these descriptors in a host without loading React. `getAllVariants()` also includes runtime registrations.

### Plugins

Use `FeaturePlugin` to add integration-specific behavior without modifying the core controller:

```ts
import type { FeaturePlugin } from "@vokality/ragdoll";

let unsubscribe: (() => void) | undefined;

const telemetryPlugin: FeaturePlugin = {
  name: "telemetry",
  initialize(controller) {
    unsubscribe = controller.getEventBus().subscribe((event) => {
      // forward to analytics
    });
  },
  destroy() {
    unsubscribe?.();
  },
};

controller.registerPlugin(telemetryPlugin);
```

Plugins are optional and run inside the controller's update loop.

### Testing utilities

`@vokality/ragdoll/testing` exposes builders, mocks, and a spy event bus for pure domain tests:

```ts
import {
  CharacterStateBuilder,
  HeadPoseBuilder,
  SpyEventBus,
} from "@vokality/ragdoll/testing";
```

These utilities never pull in React, letting you test controllers, state transitions, and event flows in isolation.

### Types

```tsx
import type {
  RagdollTheme,
  FacialMood,
  FacialAction,
  HeadPose,
} from "@vokality/ragdoll";
```

## Requirements

- React 19
- A browser with Canvas 2D, Path2D, and ResizeObserver
- TypeScript (recommended)

## License

MIT

### Renderer visual review

From the repository root, run `bun run dev:character`, then open
`http://localhost:5174/packages/ragdoll/tests/renderers/preview.html`.
Choose a mood and theme, then try each gesture on all five characters together. The Electron regressions check visible gesture changes, gaze direction, resizing, and cleanup.

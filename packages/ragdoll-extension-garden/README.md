# Virtual garden

Grow a tiny garden by watering and finishing activities.

Use `get_garden` or `water_garden`. The garden accepts one watering per local day and remembers the latest 1,024 activity IDs to avoid duplicate rewards. Without a daily activity feed the watering action still works.

Register `createExtension()` with a host providing storage, logging and timers. Lumen users can turn this card off under Settings → Extensions → Features.

The card uses a typed scene panel. Choose an empty spot to change the seedling or queue the next flower. The saved planting order persists across meadows. Older saves use the original order. A flower that already earned a step keeps its spot. Open the question mark for care instructions.

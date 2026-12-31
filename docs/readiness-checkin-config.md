# Readiness check-in configuration

## Questions

src/data/readiness-questions.json defines the four questions, their order, wording, four choice labels, scores (1 to 4), SVG icons and mapsTo API field. Each of body, energy, sleep and focus appears exactly once. The shared engine maps these choices to the unchanged backend payload.

## Result copy

src/data/readiness-sport-copy.json contains this app's result headlines, captions, training lines, preparation copy and tip display text. Internal IDs are only data keys and are not rendered.

## Tip topics

Tips are read-only. There are no checkboxes and no completion storage.

src/data/readiness-tip-topics.json contains the mapping and this app's icons.

1. Use the tip's optional topic when present.
2. Otherwise use its sourceTag. The load sourceTag maps to training.
3. For energy or none drivers, match the configured water and food patterns against the displayed text.
4. Otherwise use its driver: sleep to sleep, focus to focus, body to body, energy to training, and none to body.

The optional topic field is defined in src/data/gauge-suggestions.schema.json. Food and water can share the energy driver, so those entries specify separate topics. A tip covering both food and water uses food. BJJ and Yoga use sleep for coffee timing tips. Backfilled tips use their own topic.

Gauge tips exclude the tips shown on the same day's result screen. The remaining tips in the gauge's level lead each day with the main driver when available, and rotate daily through that level with backfill, without repeating a tip until the pool cycles.

# Recomp

A small personal food and training log for iPhone, installed from Safari with "Add to Home Screen".

**This repository holds only the app's code and public food and exercise lists. It contains no personal data.** The log is kept on the phone. Photos, notes and voice recordings go to Google's Gemini only when you ask the app to read them, with your own API key, which is stored on the phone. A Claude API key works too.

These files are built from another repository, so changes made here are overwritten.

- Packaged foods: [Open Food Facts](https://world.openfoodfacts.org), [Open Database Licence](https://opendatacommons.org/licenses/odbl/1-0/).
- Basic foods: Canadian Nutrient File 2026, Health Canada.
- Peruvian foods: Tablas Peruanas de Composición de Alimentos 2017, Instituto Nacional de Salud, from [this transcription](https://github.com/SJacoboZavaleta/TablaAlimenticiaPeru2017) (MIT).
- Exercises: [free-exercise-db](https://github.com/yuhonas/free-exercise-db) (public domain).
- `vendor/anthropic.js`: [Anthropic SDK](https://github.com/anthropics/anthropic-sdk-typescript), Apache 2.0. `fonts/`: Barlow, SIL Open Font License.

# A chat-first app

The researcher opens the app and finds a form, Settings with keys at the bottom, and no place to
talk to the agents. The user called the flow "trash". This plan makes a conversation the centre.

## Calls made

- **Research assistant** (`/assistant`) is the first screen of every project, and the first run.
  One thread shows the researcher's questions, the answers from the library (with sources), every
  agent's work as a live task row with its steps, and every approval as a card answered in place.
  A "Next step" card says what to do now and does it in one click.
- **Prompt bar**: typing text asks the library (`literature.chat`). `/` opens commands (plan,
  screen, gaps, draft, review, check, export, experiment, Zotero, and screens to open). `@` adds a
  paper to the question. With no project open, the first message is the topic: the app asks for a
  folder and starts the project and its plan.
- **No model yet**: the thread starts with a "Connect a model" card (provider, key, model).
- **Settings**: providers come first, each a card with its own key field and Test button. Presets
  for OpenAI, Anthropic, Google, Groq, OpenRouter and Ollama. Models are picked from the
  provider's own list (`keys:models`, new IPC), with one default for every agent and an optional
  per-agent override.
- UI primitives adapted from Beautiful UI (github.com/TurboKach/ai-native-react-components, MIT):
  prompt bar, chat messages, thinking trace, task rows, suggestion card, shimmer. They are rewritten
  with props and our tokens, in `@libre/ui`, and credited in `THIRD_PARTY_NOTICES.md`.

## Order

1. `@libre/ui`: chat primitives and their keyframes.
2. Core `listProviderModels`, contracts `keys:models` (additive), main handler.
3. Settings redesign.
4. Assistant screen, default landing, sidebar.
5. Tests (unit and e2e), docs.

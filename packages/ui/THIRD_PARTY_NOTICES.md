# Third-party notices

## Orca

The look of `@libre/ui` and the window layout in `apps/desktop` follow Orca,
https://github.com/stablyai/orca. Class strings, colors and component shapes in these files are
adapted from Orca's renderer (`src/renderer/src/assets/main.css` and
`src/renderer/src/components/ui/`): `tailwind.css`, `Button.tsx`, `Badge.tsx`, `Card.tsx`,
`Field.tsx`, `Tooltip.tsx`, `DropdownMenu.tsx`, `Sidebar.tsx`, `TabStrip.tsx`, `AppShell.tsx`.
Orca's name and logo are not used.

MIT License

Copyright (c) 2026 Lovecast Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Beautiful UI

The chat building blocks in `Chat.tsx` and `PromptBar.tsx` (prompt bar with `/` commands and `@`
sources, messages, task rows with a thinking trace, suggestion card, shimmer) and the `lr-fade-up`
and `lr-shimmer` animations follow Beautiful UI, https://www.beautifului.dev/, source at
https://github.com/TurboKach/ai-native-react-components. So do `LoadingState.tsx` (the pixel-grid
loader with its timer and the `lr-pixel-on` animation), `ThinkingTrace.tsx`, `StreamingText.tsx`
(with the `lr-blur-in` and `lr-caret` animations), `CodeBlock.tsx`, `RecommendationCard.tsx`,
`ContextCards.tsx`, `CommandPalette.tsx` (from Search), `FilterChips.tsx` (from Filter Table),
`GlideMenu.tsx`, `ResearchFlow.tsx` (from Flowchart), `SelectionActions.tsx` and `Pills.tsx`
(ValuePill and EntityChip), taken from the registry at https://www.beautifului.dev/r/registry.json. They are rewritten with props and this package's
tokens; no demo data is used.

MIT License

Copyright (c) 2026 Turbo

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

# Learn Notes for DeepSeek Harness

[简体中文](README.md) · [Interactive Loop Transformer walkthrough (Chinese)](https://www.bilibili.com/video/BV1tN1izyEJy/) · [35-second web and PDF capture demo](https://www.bilibili.com/video/BV1eoyhz6EUp/)

**dsh-note-to-learn** is an independent, MIT-licensed plug-in for DeepSeek Harness Desktop. Read sources in the DSH sidebar, ask about a selection, and save the useful parts of the answer in an editable notebook.

![Right-clicking a web excerpt to add it to the chat draft](docs/images/capture-web.jpg)

## DSH 0.4 support in 0.3.1

Focus mode shows replies to questions you ask after entering the reader. Follow the reply as it streams, then select **Save to notes** once it finishes. In a multi-folder workspace, the sidebar and agent keep using the session’s existing working directory. If the session has no directory, both look up the main directory of the workspace that owns the session. Existing notes stay in place.

We tested isolated DSH web clients on 0.3.0-rc.2 through rc.5, 0.4.0-rc.1 and rc.2. Support for 0.4.1-alpha.1 is experimental. You can check for plug-in updates from Page actions on both DSH release lines.

## New in 0.3.0: narrative scientific plots and editorial reading

- **Multi-panel story plots**: `plot` accepts 2–5 shared-axis panels with a `kicker`, subtitle, numbered titles, compact `stats` readouts, one shared legend and a caption. Each panel carries one step of the explanation instead of squeezing another line into a crowded axis.
- **A fuller figure grammar**: series support role-based `tone` (ink / blue / teal / orange / violet / gold / red / slate), solid/dashed/dotted `stroke`, `smooth` curves, `fill` areas, `marker` shapes and uncertainty intervals. Panels may add `marks` (`vline`, `hline`, `arrow`, `band`) and leader-line `annotations`.
- **Concept diagrams**: `diagram` nodes accept `tone: plain | soft | primary`, and edges accept `style: solid | dashed | dotted`; feedback and skip-level edges still route around the right side.
- **Editorial reading surface**: headings, callouts, framed display equations, tables, figure cards and legends share tokens that follow DSH light and dark themes.
- **Ready for agents**: `note_create`, `note_edit` and `note_figure` ship a narrative-plot example and composition guidance. A text block may hold 40,000 characters and a figure JSON 30,000 characters. Existing `plot`, `flow`, `bar` and `diagram` JSON remains valid.

![Narrative multi-panel plot and editorial note example](docs/images/narrative-plot.png)

## Install on Windows

### Install from npm and update in one click

Open Desktop once to initialize its profile. Choose the official npm registry in the plug-in manager and look up [dsh-note-to-learn](https://www.npmjs.com/package/dsh-note-to-learn). DSH 0.4 requires plug-in version 0.3.1 or newer. If the registry or `@latest` still offers 0.3.0, use the local archive below. If Desktop has registered the `dsh` command, you can also close Desktop and run this in PowerShell.

```powershell
dsh plugin --profile desktop add dsh-note-to-learn@latest
```

Open **Learn Notes → Page actions (···) → Check for updates**. When a compatible stable release is available, select **Update now**. The plug-in saves open notes before DSH installs the update. If saving fails or PadNote tasks are pending, resolve those first. Restart DSH if prompted.

### Install a local archive

Select `dsh-note-to-learn-0.3.1.tgz` in the plug-in manager, or close Desktop and run this command in the directory containing the archive. See [GitHub Releases](https://github.com/shiyan688/dsh-note-to-learn/releases) for published versions. Manage local archives and Git installations in DSH. To switch to one-click updates, save your notes, remove the old plug-in while keeping its data, and install it from npm once.

```powershell
dsh plugin --profile desktop add '.\dsh-note-to-learn-0.3.1.tgz'
```

Reopen Desktop, open a workspace session, and select **学习笔记** (Learn Notes) near the top of the left sidebar. This opens notes alongside the current conversation. Choose **English** under **Page actions (···) → 语言 / Language**. Menus, dialogs, and new suggested questions follow that setting.

Select **Enter focus mode** in a note or the native PDF toolbar to read with the same DSH composer, draft and references below the document. Each new question shows its current answer, with actions to collapse it, follow up or save it. Answers about PDFs are saved to a companion note with a link back to the source page. **Exit focus mode** returns to the conversation and sidebar.

![Focus mode in DSH Desktop. The second step of the Loop Transformer note pairs four sums, with the DSH composer below.](docs/images/focus-reading.jpg)

## Read, ask, and save the answer

Notes open in reading mode. Select text, lasso an area, ask AI, or explore a figure. To make your own changes, choose **Edit** beside the title, then **Done** when finished. The agent can write back while you read.

Use **Previous page** and **Next page** in the footer to follow the notebook's page order. In a narrow sidebar the buttons appear as arrows. Hover over a button to see the destination page title.

1. Select text in the sidebar browser or PDF preview, then right-click to add it to the conversation draft or save it to a note. The same menu starts a region screenshot.
2. On a note page, select text or an image, or lasso handwriting. Choose **Ask AI** to add the material and its note location to the DSH composer. A locally generated question appears in gray. Press **Tab** to accept it, or **Esc** to dismiss it. Edit the draft and send it when ready. Image analysis requires a model that accepts images.
3. Select part of a DSH reply and right-click to save it. Choose **Edit** on the destination page, then click the canvas to place the excerpt or append it to the page. Comparisons, step-by-step derivations, and task lists become editable note content. The original excerpt stays available to expand.

Open **Learn Notes** and choose **Import** next to the navigation button. Select one or more PDF, Markdown (`.md`, `.markdown`) or plain text (`.txt`) files. An empty section also offers **Import file**. In reading mode, drop files into the notebook. Dropping files while editing still inserts images or attachments.

Files are added in order to the section where the import began. The footer shows progress and lets you cancel. Canceling or encountering a file that fails to parse leaves the entire batch out of the notebook. Text files can be up to 2 MiB each and may use UTF-8, UTF-16 with a byte order mark, or GB18030. Each PDF can be up to 36 MiB. The converted batch can be up to 70 MiB.

Each PDF page becomes an annotatable note with its original page number. Markdown becomes an editable note with rendered headings, tables, and LaTeX. TXT keeps the original line breaks and uses the filename as the page title. For a PDF on the web, use **Page actions → Open online PDF**. If the site blocks direct access, download the file and import it locally.

## Local notebook and agent tools

**Optional PadNote pairing on Windows x64.** Both npm and GitHub release packages support pairing a tablet in **Page actions → Connect PadNote**. Approve that device for drafts or direct experiments in the selected session. DSH retains its normal tool approval flow. The tablet can preview the resulting text and PNG in the source note. [Desktop integration and test cases](docs/padnote.md)

Single-column notes reflow as you resize the sidebar. The reading toolbar holds navigation, lasso, Ask AI, Edit and page actions. Page turns and zoom sit in the footer. Wide equations scroll locally. PDF pages and ink retain their paper coordinates.

Use `note_read` with `preview: true` to inspect the note at its reading width. The result includes the reading pane width (`viewportWidth`) and the rendered image width (`renderedWidth`). The `viewportSource` field identifies the visible note, its session’s last measured note width, the sidebar, or a 420 px fallback. Preview images use DSH’s equation typography.

Type or paste `$...$` for an inline formula or `$$...$$` for a display formula in a regular rich-text block. Click a formula to edit the LaTeX.

Use **Insert image or file attachment** on the paper toolbar or drop a local image where you want it on the page. You can also paste an image from the clipboard into a regular text block and save web or PDF region captures as image blocks.

In edit mode, choose **Page actions → Insert Two Cards** to add a probability exercise. Switch between drawing without replacement and independent draws to compare the four outcomes. In reading mode, the switch is a temporary comparison. **Add to DSH draft** puts the current exercise state and your question into the editable composer.

**Page actions** also has clickable diagrams, narrative scientific plots and interactive bar charts. Diagrams support branches, joins, feedback and node/edge emphasis. Plots support shared-axis storyboards, smooth curves and filled areas, annotations, guides and arrows, markers, scatter points and uncertainty intervals. Select a legend entry to focus a series, or open **Explore data** to move the point slider. Series with the same label share the x coordinate across panels. A missing observation appears as **No sample**. Use **Edit Markdown** to change the `note-figure` data. Markdown exports retain the figure data. Agent previews and exported PDFs show the default state.

Step-by-step flows draw a separate illustration below each step title. Select a step and expand **Description** for its optional text. Supply `visual.groups` on each step. For example, `{"operator":"+","groups":[{"from":["12","14"],"to":"26"}]}` connects two addends to their sum. Notes saved with only step labels and explanations show the adjacent steps as a diagram.

Agents can append or replace a standalone editable figure with `note_figure`. Use the same figure JSON beside the relevant text in `note_create` or `note_edit`. The render review suggests diagrams or plots for sections on workflows or trends.

Organize pages into notebooks, sections, and subpages. Link pages, add tags, and search text and OCR results. Use rich text, tables, checklists, attachments, pressure-sensitive ink, highlighters, an eraser, and shapes on the canvas. Pages have version history and a trash folder. On-device OCR reads Simplified Chinese and English.

Notes live in `$DSH_HOME/storages/dsh-note-to-learn`, grouped by workspace path. Sessions in the same workspace share notes. Export the visual page as PDF, editable text as Markdown, or a full workspace backup as JSON. Markdown exports with attachments come as a ZIP. Restoring a backup replaces the workspace's notes. Page history stays in the local data directory.

The DSH agent can browse the notebook hierarchy and recycle bin with `note_list` and find and read notes with `note_search` and `note_read`. The `note_create` and `note_edit` tools guide the agent to use renderable LaTeX, define symbols and assumptions, and illustrate each difficult point with a small figure and example. Their parameters include mixed Markdown and interactive figure examples. With `note_manage`, the agent can create notebooks and sections, rename entries, move or copy pages, and trash or restore entries. Read the latest `blockVersion` before replacing or removing a block with `note_edit`. A successful write returns the saved `revision`.

Markdown uses consistent typography for headings, quotations, equations, tables, and interactive figures. Full-width flowing pages size to their rendered content. With the session open in DSH Desktop or the web client, `note_create` and `note_edit` return the first preview image and whole-page diagnostics for the saved revision. Diagnostics identify invalid LaTeX, unclosed delimiters, invalid figures, and overflow by block and image part. The agent can inspect later parts with `note_read({ pageId, preview: true, previewPart: 2 })`, fix issues, and check the new revision. Image-capable models can see the preview. Text-only models still receive diagnostics.

## Develop

```powershell
npm ci
npm test
npm pack
```

Set `DSH_NOTE_TEST_BROWSER` to the Chrome or Edge executable before running `npm test` to exercise real measurements at both zoom levels and the rendered image round trip. Set `DSH_NOTE_TEST_RUNTIME` to a separate npm directory with DSH `0.4.0-rc.2` installed to exercise the native tool registry and inbox. To include the optional Windows pairing helper, follow the [packaging instructions](docs/padnote.md#打包扫码组件) before packing.

The browser bundle is built with esbuild. The client talks to the host through DSH's authenticated connection. PDF.js resources and OCR language data are installed as dependencies. See [LICENSE](LICENSE) for the plug-in license. Dependencies carry their own licenses.

After changing the client, run `npm run build` and commit the regenerated `dist/client.js` alongside the source. Plugin markets that install from GitHub use that file directly.

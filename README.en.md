# Learn Notes for DeepSeek Harness

[简体中文](README.md) · [Interactive Loop Transformer walkthrough (Chinese)](https://www.bilibili.com/video/BV1tN1izyEJy/) · [35-second web and PDF capture demo](https://www.bilibili.com/video/BV1eoyhz6EUp/)

**dsh-note-to-learn** is an independent, MIT-licensed plug-in for DeepSeek Harness Desktop. Read sources in the DSH sidebar, ask about a selection, and save the useful parts of the answer in an editable notebook.

![Right-clicking a web excerpt to add it to the chat draft](docs/images/capture-web.jpg)

## Install on Windows

### Install v0.1.11 from GitHub

The plug-in targets DSH Desktop 0.2.2 release candidates. Open Desktop once to initialize its profile, then add the downloaded package in the plug-in manager. [Download the v0.1.11 package](https://github.com/shiyan688/dsh-note-to-learn/releases/download/v0.1.11/dsh-note-to-learn-0.1.11.tgz)

If Desktop has registered the `dsh` command, you can also close Desktop and run this command from the download directory in PowerShell.

```powershell
dsh plugin --profile desktop add '.\dsh-note-to-learn-0.1.11.tgz'
```

### Install from npm

In the plug-in manager, choose the official npm registry and search for `dsh-note-to-learn`. This command installs the version tagged `latest` on npm. [View npm versions](https://www.npmjs.com/package/dsh-note-to-learn)

```powershell
dsh plugin --profile desktop add dsh-note-to-learn@latest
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

The **Page actions (···)** menu imports local PDF and Markdown files. An online PDF must allow direct access. If the site blocks it, download the file and import it locally. Imported PDFs keep their page numbers and support annotations.

## Local notebook and agent tools

**Optional PadNote cooperation.** Choose **Page actions → Connect PadNote** to enable tablet tasks for one conversation. A DSH-compatible PadNote Connection Assistant can put selected notes into an empty, editable draft. Text and PNG results go back to the original task. On-device pairing also requires DSH support in PadNote and the Windows assistant. [Desktop integration and test cases](docs/padnote.md)

Single-column notes reflow as you resize the sidebar. The reading toolbar holds navigation, lasso, Ask AI, Edit and page actions. Page turns and zoom sit in the footer. Wide equations scroll locally. PDF pages and ink retain their paper coordinates.

Use `note_read` with `preview: true` to inspect the note at its reading width. The result includes the reading pane width (`viewportWidth`) and the rendered image width (`renderedWidth`). The `viewportSource` field identifies the visible note, its session’s last measured note width, the sidebar, or a 420 px fallback. Preview images use DSH’s equation typography.

Type or paste `$...$` for an inline formula or `$$...$$` for a display formula in a regular rich-text block. Click a formula to edit the LaTeX.

Use **Insert image or file attachment** on the paper toolbar or drop a local image where you want it on the page. You can also paste an image from the clipboard into a regular text block and save web or PDF region captures as image blocks.

In edit mode, choose **Page actions → Insert Two Cards** to add a probability exercise. Switch between drawing without replacement and independent draws to compare the four outcomes. In reading mode, the switch is a temporary comparison. **Add to DSH draft** puts the current exercise state and your question into the editable composer.

**Page actions** also has clickable diagrams, scientific plots, and interactive bar charts. Diagrams support branches, joins, and feedback. Plots support multiple lines, scatter points, and uncertainty intervals with labeled axes and a data-point slider. Use **Edit Markdown** to change the `note-figure` data. Markdown exports retain the figure data. Agent previews and exported PDFs show the default state.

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

Set `DSH_NOTE_TEST_BROWSER` to the Chrome or Edge executable before running `npm test` to exercise real measurements at both zoom levels and the rendered image round trip. Set `DSH_NOTE_TEST_RUNTIME` to a separate npm directory with DSH `0.2.3-alpha.2` installed to exercise reloads against its tool registry.

The browser bundle is built with esbuild. The client talks to the host through DSH's authenticated connection. PDF.js resources and OCR language data are installed as dependencies. See [LICENSE](LICENSE) for the plug-in license. Dependencies carry their own licenses.

After changing the client, run `npm run build` and commit the regenerated `dist/client.js` alongside the source. Plugin markets that install from GitHub use that file directly.

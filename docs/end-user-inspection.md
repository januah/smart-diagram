# Smart Diagram end-user inspection

13 December 2026 · Build `d18cf04` · [Active tasks](../TASKS.md#inspection-backlog) · [Implementation plan](#implementation-plan) · [Test scope](#test-scope)

**Hold release for real project work.** Opening saved diagrams can leave a white screen. Once inside, an ordinary rename can save a partial graph. A new user can wait for a successful local generation and still have nothing editable. Two downloaded PDFs appeared blank. Start by making it safe to open, change and recover a diagram.

| Before collapsing Order service | After renaming one visible node and reopening |
|---|---|
| ![Six nodes connected by five edges inside and outside one group](inspection-2026-12-13/before-edit.png) | ![Three disconnected nodes remain in the latest saved revision](inspection-2026-12-13/after-edit.png) |
| Six nodes, five edges, one group | Three nodes, zero edges, zero groups |

**Keep the parts that worked.** Template filtering and icon placement, cancelling a delayed job, dragging a card and reopening it, blocking invalid JSON, rejecting a chat proposal without a write, and following a linked diagram back all worked in the tested paths.

## Implementation plan

Use the [project requirements](../PRD.md) for feature scope. The priorities here describe observed user impact. **P0** blocks a core journey, risks losing work or makes output unusable. **P1** covers other material gaps. S means a localized change, M spans several components and L needs multiple implementation steps. Sizes and responsible areas are proposed for planning.

| Order | Work and dependencies | Exit test |
|---|---|---|
| 1 · Protect work | Start with UX-01 alone. Reproduce UX-02–07 without the browser workaround, then separate display state from saved state and share one revision-aware save path. Storage can proceed independently. | On disposable copies, repeat collapse, failed save, two-tab conflict, presentation, import and fresh restore. No silent changes or false success. |
| 2 · First useful result | UX-08–12. Use the safe save path for Apply. Start with controlled jobs, then use a real local model. | A first-time user creates a named flow, reviews it, edits one step and reopens the result. Cancellation and rejection leave the original intact. |
| 3 · Visual fidelity | UX-13–17. Establish shared geometry before validating formats. Start the PDF decoding fix alongside phase 1. | Compare canvas and opened files side by side. Trace both decision branches, inspect every group and round-trip the source. |
| 4 · Daily use | UX-18–24. Build authoring on the saved document and geometry. Apply keyboard and contrast requirements to every earlier phase as well. | A keyboard-only user finds, modifies, recovers, presents and exports a diagram at laptop size. |
| 5 · Release review | Run the acceptance checks below on the installed build. Keep [TASKS.md](../TASKS.md) as the only progress checklist. | Record results by build, fixture, viewport and model. Leave failed checks open with reproduction steps. |

**Immediate precautions.** Until fixes ship, work on copies, keep groups expanded during edits, avoid editing shortcuts in Present and verify saved changes after reopening. Inspect downloaded files before sharing. Keep original attachments separately. If a release must go out early, disable unsafe actions with a visible explanation.

**Suggested usability check.** Give a first-time analyst the three-step order prompt, a returning architect a project containing two diagrams, and a presenter a saved walkthrough. Ask each to finish the corresponding journey above without help. Record completion, time, wrong turns, requests for help and whether they can tell what was saved. These are proposed tests, not measured participant results.

## Findings and acceptance checks

Each entry gives the observed problem followed by the proposed change and how to verify it. Reproduce destructive cases only on disposable copies.

## 1. Protect existing diagrams

### UX-01 Open saved diagrams reliably

**P0 · Web · S · FR-04**

Opening Payments VPC from Home or Order retry flow by URL yielded an empty white page. The web typecheck reports TS2304 at DiagramCanvas.tsx lines 767 and 771. CanvasInner omits onNodeResized from its arguments.

**Acceptance.** Bind the callback and give rendering failures a recovery screen with Retry, Dashboard and Download saved JSON. Require a clean web typecheck and open all five fixtures and one new template from Home and a direct URL without the test workaround.

### UX-02 Keep hidden elements when editing

**P0 · Editor · M · FR-06/09**

On an Order retry flow copy, collapse Order service. JSON immediately drops from 6 nodes, 5 edges and 1 group to 3, 0 and 0. The server still has everything. Rename Order placed to Order created and leave the field. Reload now shows only three disconnected nodes. The previous revision survives.

**Acceptance.** Use the full document for edits, source, history and default exports. Use the collapsed view only for display. Collapse alone must write nothing. Rename while collapsed, expand and reload. Only the label may differ, including in an export. Repeat with nested groups and a pin.

### UX-03 Show whether the current edit was saved

**P0 · Web + API · M · FR-01/09**

Return 503 for a revision save after relabeling Retry queue. The [green Saved badge](inspection-2026-12-13/unsaved.png) still shows the previous revision. No alert appears and reload loses the edit.

**Acceptance.** Serialize saves per diagram. Show Saving until acknowledged, then Saved or “Couldn’t save. Your changes are still here.” Offer Retry and Save a copy. Preserve the draft across navigation or warn before leaving. Test slow, failed and retried writes. Reopen the latest edit once, without duplicate revisions.

### UX-04 Prevent older drafts from replacing newer work

**P0 · Web + API · L · FR-07/09/10**

Edit JSON, rename a different node on the canvas, then save the pending JSON. The rename disappears. In a second test, applying an earlier chat proposal overwrote a newer revision made through the API to simulate another tab.

**Acceptance.** Capture the original revision when a draft, import or proposal starts. Require that base on update and reject stale writes atomically. In two tabs, save B then apply A. B must survive and A must remain available to compare, reapply deliberately or save separately.

### UX-05 Make presentation and dialogs safe

**P0 · Web · S · FR-04/14**

Select Retry queue, enter Present and press Delete. A new revision removes the node and two connections. Escape exits presentation but cannot undo the deletion.

**Acceptance.** Scope editing commands to an active editable canvas. Test Delete, Backspace, Undo and Redo during presentation, in a modal and while typing. Graph and revision count must stay unchanged. Escape restores focus and the original selection.

### UX-06 Restore backups containing files

**P0 · Storage · M · PRD §8**

Upload one text file, choose Back up now and restore the unchanged JSON. The app rejects its own project/file storage key with invalid_backup. Removing attachment records allowed a same-dataset restore with existing rows skipped. This does not demonstrate recovery on a new device.

**Acceptance.** Version the manifest and validate the project and filename separately. Include file bytes in a portable archive or guide users through a verified companion folder. Restore on a clean instance, reopen the file and compare bytes, IDs and history. Repeat without duplicates. Report missing files and reject unsafe paths before writing.

### UX-07 Block destructive Mermaid imports

**P0 · Editor · M · FR-16**

Paste a flowchart TD header followed by `a[Draft] --> b[Done]`. Preview reported zero nodes and Apply remained enabled. With separate node declarations, the server saved 2 nodes and 1 edge while the editor showed the previous 6 and 5 until reload.

**Acceptance.** Disable Apply for empty or invalid output, show removals and offer Import as copy. Wait for the save before updating the editor. With a delayed response, verify source, canvas and reload agree. On failure retain the pasted text and original graph.

## 2. Get from a blank page to a saved result

### UX-08 Make the first diagram intentional

**P1 · Design + Web · M · FR-01/02/15**

[Use template on a clean profile](inspection-2026-12-13/first-error.png) gives a red instruction to create a project first. New diagram creates two Untitled records. With projects present, a browser prompt asks for a number. An empty diagram shows a sample payment network with apparent selection handles, empty JSON and an enabled SVG export that returns 409.

**Acceptance.** Use one named dialog with project picker, Create project, diagram name and Blank, Generate, Template or Import. Keep the chosen template through project creation. Show the example only on request. Cancel creates nothing. A blank draft shows a next action and explains why export is unavailable. A template creates exactly one editable diagram.

### UX-09 Turn a completed generation into editable work

**P0 · Editor + API · L · FR-02/03**

Request Receive order → Check stock → Ship order. The live local job returned the three steps and two edges in about 53 seconds. [Completed still shows the payment sample](inspection-2026-12-13/live-completed.png). No preview, Apply, JSON or saved revision appeared. A controlled six-node response behaved the same. Hiding the prompt panel reset typed input.

**Acceptance.** Retain prompt and job state per diagram. Show Ready to review with preview, assumptions, warnings, Apply, Discard and Retry. Bind generated IDs to the actual project and diagram before saving. The live candidate supplied different IDs. Confirm replacement of existing work. Apply once, rename a step, reopen and export the same flow. Cancel and Discard must write nothing.

### UX-10 Report the actual local model connection

**P1 · API + Web · M · AC-08**

[Test reported Reachable](inspection-2026-12-13/test-url.png) for an unused local port and persisted it before Save. A model-list 503 still showed connected and example models. An empty successful list showed unreachable. Blocking the app API displayed fixture projects.

**Acceptance.** Probe the typed URL without changing settings. Use the saved endpoint consistently for discovery, probing and jobs. Test loading, empty, unreachable and recovered states separately. Show Retry and the relevant setup action. Keep manual editing available when only Ollama fails. Never substitute demo data during an outage.

### UX-11 Respect type and edit scope

**P1 · AI + API · L · FR-02/03/10/11**

Auto sent an architecture instruction for an explicit flowchart request. An explicit ERD selection reached the API correctly. The captured refinement request included the selected ID and instruction but lacked the current document. A plausible canned diff can mask this omission.

**Acceptance.** Honor explicit type, infer Auto with a visible override and send the relevant current graph with the selection. Validate references and scope, permit one bounded repair and preview dependent changes. Test all five explicit types, Auto flowchart and a one-node rename. Reject must leave history intact and Apply must preserve unrelated pins.

### UX-12 Show what the model will read

**P1 · AI + Web · M · FR-12**

A 38-byte retry-notes.txt containing Apricot-4137 was uploaded. The generation request carried its ID but the captured model input lacked the text. Project files reappeared on another diagram. The remove handler deletes the project attachment.

**Acceptance.** Separate Include for this request from Delete from project. Show selected text, size, truncation and unsupported formats before generation. Verify the marker reaches local inference only when selected, remains available after deselection and is treated as data. Cover text, Markdown, JSON, YAML, SQL and code.

## 3. Make the canvas and shared output readable

### UX-13 Give the diagram room on laptops

**P1 · Design + Web · M · PRD §4**

On Payments VPC with JSON, playback and both panels open, Fit leaves [109 px clipped at 1366×768](inspection-2026-12-13/arch-1366.png) and 157 px at 1280×720. At [1024×768](inspection-2026-12-13/arch-1024.png) the canvas is 326 px wide. Fit scales to about 73% and 50% at 1366 and 1024 respectively while the toolbar reads 100%.

**Acceptance.** Size the canvas to the visible area. Start with source collapsed, make docks resizable and switch to one drawer when space runs out. Move UUIDs and engine details to Diagnostics. At all three sizes verify actual zoom, full minimap, reachable commands and no clipped content after toggling panels. Preserve a wide desktop layout.

### UX-14 Keep connections and labels attached

**P0 · Rendering · L · FR-06/08**

Payments VPC has obscured group names, floating lines and no live legend. Order retry flow lacks visible yes/no labels and arrowheads. The [SVG](inspection-2026-12-13/order-svg.png) puts Validate over Order placed. The [PNG](inspection-2026-12-13/vpc.png) stacks services at top left. Saving a position and size pin changed JSON but produced identical SVG bytes.

**Acceptance.** Share final node bounds, nested offsets, pins, routing and label placement across preview and export. Reserve group headers and show a legend. Test top-to-bottom and horizontal flows plus the three-region fixture at Fit and 100%. Every branch must be traceable, no card may obscure another and a moved node must move in the export.

### UX-15 Deliver readable PDF and complete export options

**P0 · Exports · M · FR-08**

SVG, PNG at three scales and PDF downloaded. Both the order and VPC PDFs rendered almost entirely white with a noisy top row. [Rendered order PDF](inspection-2026-12-13/order-pdf.png). The PDF writer embeds compressed PNG bytes as raw pixels. JSON is available via API but absent from the menu.

**Acceptance.** Embed a correctly decoded image or use vector output. Preview the selected revision and offer JSON, full diagram or selected group, legend toggle and meaningful filenames. Open actual downloads in an independent reader. Check labels, arrows, icons, pins and bounds at each scale, no editor controls and a lossless JSON round trip.

### UX-16 Render the meaning of each diagram type

**P1 · Rendering · L · FR-11**

[Checkout authorization on canvas](inspection-2026-12-13/d-checkout-seq.png) shows four boxes. Its [SVG](inspection-2026-12-13/seq-svg.png) shows four lifelines and five numbered messages. Analytics schema shows keys but lacks relationship cardinalities. Refund approval clips the task and obscures a lane label.

**Acceptance.** Use type-specific layout and marks in both views. Verify ordered messages, returns and fragments, PK/FK and cardinalities, and readable lanes, events and gateway branches against known fixtures. A reader should be able to identify the next message or branch without opening JSON.

### UX-17 Preserve grouping through Mermaid exchange

**P1 · Shared + Web · M · FR-16**

Reimporting the order export gave [four warnings](inspection-2026-12-13/import.png) and recovered 5 of 6 nodes and 2 of 5 edges. The ID retry? failed to parse. Payments VPC kept all counts but silently reassigned 6 of 8 nodes to the wrong group.

**Acceptance.** Emit safe IDs and correctly nested subgraphs. Compare memberships, endpoints, direction and labels on round trip. Show unavoidable losses before conversion and offer JSON for full fidelity. No silent changes may pass even when counts match.

## 4. Complete everyday editing and navigation

### UX-18 Create and modify a graph without JSON

**P1 · Editor · L · FR-04/05**

Dragging persisted after reload. Selecting a node exposed no resize handles. Connection creation is disabled. The inspector offers label, subtitle, group and icon. Layers provides no clear path to add a group or edit an edge.

**Acceptance.** First deliver Add node, connect, reconnect, group and resize with keyboard alternatives. Then expose shape, color, notes, edge label, direction and style. Build two connected nodes from blank, group, resize then drag and repeat in reverse. Reopen with identical IDs, bounds, styles and endpoints.

### UX-19 Make Undo and recovery dependable

**P1 · Editor + API · M · FR-09**

After a single rename, Undo restored the old value on screen and server but Redo stayed disabled. Leaving an unchanged field also produced extra history. Revisions lists IDs and dates without compare or restore.

**Acceptance.** Separate history navigation from recording new edits. Skip unchanged values. Show change summaries, compare and Restore as new revision. Verify edit → undo → redo → reload, then restore the original while preserving both versions. A fresh edit after Undo clears Redo.

### UX-20 Help people repair JSON

**P1 · Web · M · FR-07**

Invalid syntax correctly blocks Save but the diagnostic only says invalid JSON at the root. A valid edit persists. There is no clear revert action.

**Acceptance.** Highlight syntax and locate the first error by line, column or field path. Offer Revert to saved with a dirty-state warning. Test syntax, dangling references and a corrected label. Invalid edits must leave the last valid canvas available.

### UX-21 Find and manage existing work

**P1 · Design + Web · M · FR-01/13**

At 1366×768 the first recent row starts at y=763. [Searching Checkout Flow](inspection-2026-12-13/search.png) found a project with two diagrams alongside “No diagrams match”. Opening the project jumped straight to Refund approval. A newly added diagram left a stale count and opening unrelated work retained an old breadcrumb.

**Acceptance.** Lead with Recent and Projects for returning users. Move templates behind New diagram. Open projects to a list, distinguish project and diagram matches and provide keyboard-accessible rename, duplicate, archive, restore and delete. Verify counts and trails immediately after changes. Load full revisions only when needed.

### UX-22 Make settings take effect

**P1 · Web + API · M · PRD §4**

Set context to 8192, turn off the grid and choose retention of 100. Save reported success but all three reverted on reload. Dark, Open log folder and Run model capability probe lack working handlers.

**Acceptance.** Only expose supported actions as enabled. Validate, persist and read back each field. Test reload and verify the next request and canvas use the values. Explain retention consequences before applying. Show actionable failures and keep unsaved values for retry.

### UX-23 Support keyboard use and readable instructions

**P1 · Design + Web · M · AC-13**

Import left focus on its trigger, Tab moved to Present behind the overlay and Escape left it open. Recent actions appear on hover. Some generation and settings controls lack accessible names. Inspector instructions measured 2.56∶1 and 1.48∶1 against white.

**Acceptance.** Use named modal dialogs, contain focus, support Escape and restore focus. Provide visible keyboard actions and correctly labeled fields. Verify tab and arrow navigation from dashboard to export. Target at least 4.5∶1 for ordinary text and 3∶1 for essential controls. Distinguish boundaries with labels and line patterns.

### UX-24 Keep walkthroughs easy to follow

**P1 · Web · M · FR-13/14**

Play, pause, step and linked navigation worked. A [scene target](inspection-2026-12-13/playback.png) approached the minimap and the caption was cut off. With Reduced motion checked, scene two still used the sd-edge-flow animation.

**Acceptance.** Reserve caption and minimap space when framing scenes. Wrap captions and disable animated edges and camera transitions under reduced motion. Step through every scene, pause, restart, follow a link and return to the same view. Verify actual motion stops.

## Test scope

I used Playwright with headless Chromium, an isolated PostgreSQL database, synthetic records and the five bundled examples. Viewports ranged from 700×760 to 1920×1080. The review follows the user journeys in PRD §2. It was a single evaluator walkthrough without participant interviews.

- **Unmodified app.** Dashboard, new drafts, generation, settings, storage and the crash on opening saved diagrams. The command `npm.cmd run typecheck -w apps/web` failed twice on the missing callback reference in [DiagramCanvas](../apps/web/src/renderers/DiagramCanvas.tsx).
- **Conditional editor evidence.** To get past the crash, the test browser added just the missing callback binding to the served CanvasInner arguments. All populated-editor observations and download actions used this workaround. Application files and server export logic were unchanged. Confirm these findings again after UX-01.
- **Controlled and live runs.** One live local Ollama flowchart run confirmed the missing result. Other responses were controlled to isolate interface behavior. Save failures, delays, unavailable services and an empty model list were simulated. I checked revision contents through the API and after reload. I inspected rendered SVG and PNG files and used Poppler to render two PDF downloads. I did not execute Clear all data.

## Release verification

Run lint, typecheck, unit, integration and relevant browser tests per milestone. Rebuild shared code before dependent tests. Start with fixtures and record failures before fixes.

| PRD checks | Required evidence before sign-off |
|---|---|
| AC-01, AC-04, AC-06 | Keep the original 18/20 architecture and flowchart threshold independent of the 12 added ERD, sequence and BPMN prompts in the [corpus](../tests/acceptance/ac01-corpus.json). Score each type separately. Test Apply and reopen as well as response validity. All five types have request paths. |
| AC-02, AC-03, AC-05, AC-07 | Save before/after screenshots and compare IDs, geometry, grouping, labels and downloaded files. Test reduced motion and breadcrumb return. |
| AC-08, AC-09, AC-12 | Exercise missing model, timeout, overflow, cancel, service outage, stale revision and recovery. Block external network access while retaining local services, then generate through export. Repeat the safety suite with attachment restore and context handling. |
| AC-10, AC-11 | Measure 100 nodes and 150 edges against layout under 3 seconds and interaction near 30 FPS. Report generation p50/p95, memory and failures for 10–20 and 50–100 nodes against 120 and 300 seconds. Verify timing units first. The live job reported durationMs of 29,890,767,800 despite about 53 seconds of elapsed job time. |
| AC-13 | Repeat keyboard, accessible-name, focus, contrast and non-color checks across every screen and validate with assistive technology. |

The historical 20/20 generation and 23/23 security results belong to earlier runs. Full offline, performance, model benchmark, security and accessibility acceptance remain outside this walkthrough.

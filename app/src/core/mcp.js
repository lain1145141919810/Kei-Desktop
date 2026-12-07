"use strict";
// kei-studio-mcp: Kei Studio as an MCP server for outside agents (Claude Code, Codex …), docs/sdk/STUDIO-MCP.md.
// It speaks MCP (JSON-RPC 2.0) and turns tools and resources into calls on Kei Studio's core, as the source
// "agent:<client name>". Everything goes through the same Command Bus as a person at Studio's screens: an agent may
// read, make and change works, check and draw them; deleting, restoring a checkpoint, writing a room file or changing a
// value a person set waits for that person in Kei Studio (the tool says so, and proposal_status tells the answer).
const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const SERVER = { name: "kei-studio-mcp", title: "Kei Studio", version: "0.1.0" };

const INSTRUCTIONS = `Kei Studio holds a project of "works" for Kei Desktop (an AI desktop companion drawn in 3D). A work combines installed parts: a room (scene), a character, the performances (anchored motions) to use, a look (rendering style) and bindings (Kei's activities → performances; objects or roles in the room → Kei functions).
Start with library_list (what is installed) and entity_query (what exists). Make a work with work_create, change it with edit_apply (entity.update on kind "work"), check it with validate, and look at it with render_capture before you say it is done.
A work can also arrange its room without changing the room file: room_describe lists the furniture (pieces with keys, sizes, positions), the places and what overlaps; layout_set moves, turns or hides pieces, places props from library_list and moves places. Positions are meters, y up; "at" is a piece's bottom centre; yaw is radians around y. Places inside a piece (a chair's seat) move with it.
Every change is recorded and can be undone (history_undo). Make a checkpoint before larger changes. Deleting, restoring a checkpoint, writing room files and changing values a person set are not applied at once: the result is pending_approval and a person decides in Kei Studio; ask proposal_status later. User-facing text (titles) should be Japanese.
The whole way from nothing to Kei Desktop:
1. Model and room: room_make (a room from numbers) or blender_run_script (bpy; write .glb files into os.environ["KEI_INBOX_DIR"], keep the .blend in me.workshop via blend) → inbox_import (kind scenes/props/wearables/characters, extra details) → workshop_list / workshop_part_update / workshop_part_replace.
2. Faces and motion: character_describe (bones, rest, expressions, morphTargets; ref "kei" is the official character) → clip_create (keys with bonesDeg [x,y,z] degrees or quaternions, hipsOffset, expressions; exportMotion: true writes a motion) → fit_set (the character's faces, own expressions, how things are worn and held) → mocap_video_to_vrma for a motion from a video.
3. Performances and connections: performance_save (anchor type and name, motion, expression, hold, wear, steps) → vocabulary_list (activities, Kei functions, installed plugins' pages as page:<plugin>/<entry>) → work_create → work_bind (performances, rules, clicked objects → functions or plugin pages, roles, wear, look, time).
4. Look and checking: look_save (numbers over a base look, or with .glsl shaders as one's own part) → validate → render_capture / play_interaction; look at the pictures before saying it is done.
5. Plugin (when the work needs a feature Kei does not have — a widget, a page, something Kei does while it runs): read kei://schema/plugin → plugin_save (scaffold to start; id me.<name>) → plugin_validate → plugin_test → plugin_build → plugin_install → vocabulary_list (page:<id>/<entry>, plugin:<id>:<activity>) → work_bind.
6. Out: package_build (one's own performances, looks and shaders go in) → package_install → work_activate (show it in Kei Desktop). These wait for a person unless the run has full permissions.
Marks: a person may pin marks on what they made, with a comment ("make the bangs shorter here"); a mark is a point, a range drawn round something (box, free), a line along something (line) or an arrow from a thing to where it should go (arrow; area.end is what is at its tip); it may carry words the person wrote on the picture (label) and a colour of their choosing (color: only for telling marks apart) — target.area with its points, size/length in m and the parts it covers. mark_list → mark_get (the pictures show the pin; the target names the part) → change it with the tools above → render_capture to check → mark_resolve with what you changed. Only the person closes a mark.`;

const obj = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const str = description => ({ type: "string", description });
const ANGLES = ["front", "three-quarter", "left", "right", "back", "top", "face", "scene"];
const COMMAND = obj({
    type: { type: "string", enum: ["entity.create", "entity.put", "entity.update", "entity.delete", "places.edit"], description: "Command type" },
    args: { type: "object", description: "entity.*: { kind: work|look|fit|project, id, data | set/unset }. places.edit: { scene, edits: [{ name: 'anchor.<type>.<name>', position?, yaw?, add?, type?, remove? }] }" },
    baseRev: { type: "integer", description: "Refuse with conflict if the entity's revision is no longer this" },
}, ["type", "args"]);

const TOOLS = [
    { name: "project_info", title: "Project", description: "The open Kei Studio project: entity counts, pending approvals, whether Kei Studio can draw now.", inputSchema: obj({}), annotations: { readOnlyHint: true } },
    { name: "library_list", title: "Installed parts", description: "Parts installed in Kei: rooms (with their anchor places, cameras and clickable objects with roles), characters, performances, motions, props, wearables, looks. Use these ids in works.",
        inputSchema: obj({ kind: { type: "string", enum: ["scenes", "characters", "performances", "motions", "props", "wearables", "looks", "packages"], description: "Only this kind" } }), annotations: { readOnlyHint: true } },
    { name: "entity_query", title: "Find entities", description: "Entities in the project (kind work, look, fit, project), with id, revision and title.",
        inputSchema: obj({ kind: str("work | look | fit | project"), text: str("Only those whose id or title contains this") }), annotations: { readOnlyHint: true } },
    { name: "entity_get", title: "Read an entity", description: "One entity: its data, revision (use as baseRev) and pins (fields a person set; changing them needs approval).",
        inputSchema: obj({ kind: str("work | look | fit | project"), id: str("Entity id") }, ["kind", "id"]), annotations: { readOnlyHint: true } },
    { name: "work_create", title: "Make a work", description: "A new work from installed parts. Performances that fit the room and character are chosen automatically (Kei's own rule) unless given. Returns the work and its check.",
        inputSchema: obj({ title: str("Title (Japanese)"), scene: str("Room id from library_list scenes"), character: str("Character id, default 'kei'"), look: str("Look id, default the room's"),
            performances: { type: "array", items: { type: "string" }, description: "Performance ids to use instead of the automatic choice" } }, ["scene"]) },
    { name: "edit_apply", title: "Change the project", description: "Commands applied as one transaction (all or nothing). Returns applied, or pending_approval with a proposal id. dryRun shows what would change.",
        inputSchema: obj({ commands: { type: "array", items: COMMAND, minItems: 1, maxItems: 100 }, label: str("Short Japanese description for the history"), dryRun: { type: "boolean" } }, ["commands"]) },
    { name: "validate", title: "Check works", description: "Kei's check of one work or all: missing parts, performances that cannot play in this room with this character (and why), notes.",
        inputSchema: obj({ work: str("Work id; all works when left out") }), annotations: { readOnlyHint: true } },
    { name: "render_capture", title: "Draw a work", description: "Pictures of a work drawn by Kei's own Universal Renderer (what Kei Desktop shows). Angles: " + ANGLES.join(", ") + " ('scene' is the room's own camera). Opens Kei Studio unseen if it is not running.",
        inputSchema: obj({ work: str("Work id"), angles: { type: "array", items: { type: "string", enum: ANGLES }, maxItems: 8 }, performance: str("Performance id to play first"),
            time: { type: "number", minimum: 0, maximum: 23.99, description: "Hour of day for light" }, width: { type: "integer", minimum: 160, maximum: 1280 }, height: { type: "integer", minimum: 120, maximum: 960 } }, ["work"]),
        annotations: { readOnlyHint: true } },
    { name: "room_describe", title: "The room of a work", description: "The furniture of a work's room as movable pieces (key, label, size, bottom-centre position 'at', yaw, hidden), its places (anchors where the character can be) and placed items, after the work's layout; and what overlaps. Give work, or scene for a room without a work.",
        inputSchema: obj({ work: str("Work id"), scene: str("Room id (when no work)") }), annotations: { readOnlyHint: true } },
    { name: "layout_set", title: "Arrange the room", description: "Change a work's layout (the room file stays as it is). pieces: { key: { at?: [x,y,z], yaw?, hidden? } | null }. room: { scale: [width, depth] } makes the room itself wider or deeper (0.5–2.5; walls stretch, furniture moves with them). places: { 'anchor.<type>.<name>': { at, yaw } | { removed: true } | null } (new names add places). items: the whole list of placed things [{ key, prop, at, yaw, scale? }] (prop ids from library_list props). replace: start from the room as built. Returns the overlaps afterwards.",
        inputSchema: obj({ work: str("Work id"), pieces: { type: "object" }, places: { type: "object" }, room: { type: "object" }, items: { type: "array", items: { type: "object" } }, replace: { type: "boolean" }, label: str("Japanese label for the history") }, ["work"]) },
    { name: "package_build", title: "Make a package", description: "Pack works into one kei-content package (format 3, zip) for other people's Kei: checked first (refused with build_blocked when a work has problems, unless force), the user's own parts copied in (with their performances, looks and .glsl shaders), other authors' parts named in requires. Written into the project's build folder; Kei is not changed.",
        inputSchema: obj({ works: { type: "array", items: { type: "string" }, minItems: 1 }, title: str("Japanese title"), author: str("Author"), license: str("e.g. CC0-1.0, CC-BY-4.0"), description: str("Japanese description"), version: str("x.y.z (default: next)"), force: { type: "boolean" } }, ["works"]) },
    { name: "package_list", title: "Packages", description: "Packages built for this project, and the packages installed in Kei (with the version an update can go back to).", inputSchema: obj({}), annotations: { readOnlyHint: true } },
    { name: "package_install", title: "Put a package into Kei", description: "Install a built package into Kei (the version before is kept). Needs a person's approval (pending_approval).", inputSchema: obj({ id: str("Package id"), version: str("Version") }, ["id", "version"]) },
    { name: "package_rollback", title: "Back to the version before", description: "Put back the version a package had before its last update. Needs a person's approval.", inputSchema: obj({ id: str("Package id") }, ["id"]), annotations: { destructiveHint: true } },
    { name: "character_describe", title: "A character", description: "A character's VRM version, humanoid bones, rest (each bone's position from its parent, as clip_create needs; hips: world), expressions, morphTargets (shape keys, for fit_set expressions), hipsHeight and rig signature. ref 'kei' is Kei's official character.", inputSchema: obj({ ref: str("Character id, or 'kei'") }, ["ref"]), annotations: { readOnlyHint: true } },
    { name: "reconcile_report", title: "What was lost", description: "After a room or character was exported again (Blender, a VRM tool): what the works still name that is no longer there — layout pieces and places, clicked objects, fit expressions. Nothing is removed.", inputSchema: obj({}), annotations: { readOnlyHint: true } },
    { name: "clip_export", title: "A clip as a motion", description: "Write a clip (entity kind 'clip', see kei://schema/clip) as a VRM Animation into the user's own parts; it can then be used in performances and on any VRM character. A clip without rest gets its character's (default 'kei').", inputSchema: obj({ id: str("Clip id"), loop: { type: "boolean" } }, ["id"]) },
    { name: "blender_run_script", title: "Run a Blender script", description: "Run Python (bpy) in Blender in the background, optionally on a .blend inside the user's own parts (blend: relative path; made empty first when it does not exist, and saved there). Environment: KEI_INBOX_DIR (write exported .glb/.vrm/.vrma here, then inbox_import), KEI_WORKSHOP_DIR, KEI_PROJECT_DIR, KEI_BLEND_PATH, KEI_VRM_ADDON_DIR. Code runs on the user's computer: it waits for a person's approval (or the run's full permissions). Returns exit, output (last 12000 characters), inbox (files it wrote there), blend, blendExists.",
        inputSchema: obj({ code: str("Python for Blender (bpy)"), blend: str("A .blend inside the user's parts, e.g. blender/room.blend"), timeoutMs: { type: "integer", minimum: 10000, maximum: 300000, description: "Default 180000" } }, ["code"]), annotations: { destructiveHint: true } },
    { name: "inbox_list", title: "Inbox", description: "Files that outside tools brought into the project (inbox/), not yet checked.", inputSchema: obj({}), annotations: { readOnlyHint: true } },
    { name: "inbox_import", title: "Bring a file in", description: "Check a file from the inbox the way Kei checks parts and take it into the user's own parts. extra: details to keep with it (scenes: home, camera, look, idle, character; wearables: attach, bone, offset, rotation, scale, slot; motions: loop). Returns the part and what Kei read (a room's anchors, cameras, objects).",
        inputSchema: obj({ file: str("File name in the inbox"), kind: { type: "string", enum: ["characters", "motions", "props", "wearables", "scenes"] }, title: str("Japanese title"), extra: { type: "object", description: "Details by kind (see description)" } }, ["file", "kind"]) },
    { name: "workflow_start", title: "Start a workflow", description: "Start making a work in steps (template 'standard': character, motions, room, things, connections, package). The person sees it in Kei Studio.", inputSchema: obj({ goal: str("What the person wants, in their words"), template: str("standard") }, ["goal"]) },
    { name: "workflow_status", title: "Workflow", description: "A workflow's steps and their status (waiting, manual, checking, review, done, failed), gate results and notes; or all workflows.", inputSchema: obj({ run: str("Workflow id; all when left out") }), annotations: { readOnlyHint: true } },
    { name: "workflow_step_begin", title: "Begin a step", description: "Take a workflow step (a checkpoint is made first). Do the step with the other tools, then workflow_step_done.", inputSchema: obj({ run: str("Workflow id"), step: str("Step id") }, ["run", "step"]) },
    { name: "workflow_step_done", title: "Finish a step", description: "Say a step is done: its gates run (validate …); steps the person reviews wait for them.", inputSchema: obj({ run: str("Workflow id"), step: str("Step id"), summary: str("What was done (Japanese)") }, ["run", "step", "summary"]) },
    { name: "play_interaction", title: "Play and record", description: "Play-in-Editor: play a performance in a work (or what a click on a thing would do: click = object id, name or label) and record it — pictures at a pace (fps ≤ 10, ≤ 20 s, up to 8 returned), where the character is at each, and a short video (kei://captures/<id>/video).",
        inputSchema: obj({ work: str("Work id"), performance: str("Performance id"), click: str("A thing in the room (id, name or label)"), seconds: { type: "number", minimum: 1, maximum: 20 }, fps: { type: "integer", minimum: 1, maximum: 10 }, angle: { type: "string", enum: ANGLES } }, ["work"]), annotations: { readOnlyHint: true } },
    { name: "room_make", title: "Make a room", description: "Make a room from numbers into the user's own parts: shape rect or L, width/depth/height in metres (2–12, height 2.2–5), windows 0–4, floor and wall colours (#rrggbb). Give scene (a room made this way) to make it again at another size: works keep their layouts (needs approval). Then work_create with the returned scene.",
        inputSchema: obj({ title: str("Japanese title"), shape: { type: "string", enum: ["rect", "L"] }, width: { type: "number" }, depth: { type: "number" }, height: { type: "number" }, windows: { type: "integer" }, floor: str("#rrggbb"), wall: str("#rrggbb"), scene: str("A made room to make again") }) },
    // ---- the whole way: one's own parts, faces and motion, performances, connections, looks, showing in Kei
    { name: "workshop_list", title: "My parts", description: "Everything in the user's own parts (me.workshop): characters, motions, scenes, props, wearables with their whole entries, performances, looks, and .blend files kept there.", inputSchema: obj({}), annotations: { readOnlyHint: true } },
    { name: "workshop_part_update", title: "Change a part's details", description: "Details of one of the user's own parts (me.workshop/…), written at once: title; scenes: home, camera (place names), look, idle, character; wearables: attach (head-top, eyes, hip-left, hip-right, back), bone, offset [x,y,z] m, rotation [x,y,z] degrees, scale, slot; motions: loop.",
        inputSchema: obj({ id: str("me.workshop/… part id"), patch: { type: "object", description: "Fields to set (see description)" } }, ["id", "patch"]) },
    { name: "workshop_part_replace", title: "Replace a part's file", description: "Put a file from the inbox in place of one of the user's own parts, keeping its id (works that use it keep working). Needs approval; can be undone.", inputSchema: obj({ id: str("me.workshop/… part id"), file: str("File name in the inbox") }, ["id", "file"]) },
    { name: "workshop_part_remove", title: "Remove a part", description: "Remove one of the user's own parts and its file. Needs approval; can be undone.", inputSchema: obj({ id: str("me.workshop/… part id") }, ["id"]), annotations: { destructiveHint: true } },
    { name: "clip_create", title: "Make a motion clip", description: "A keyframed motion with faces, as a clip (then a motion with exportMotion: true, or clip_export). keys: [{ t: seconds, bonesDeg: { <VRM humanoid bone>: [x,y,z] degrees (XYZ) } or bones: { bone: [x,y,z,w] }, hipsOffset: [x,y,z] m from rest (or hips: absolute), expressions: { name: 0..1 } }]. Rotations are normalized local rotations (rest = 0); positive x on an upper arm moves it forward and down. rest comes from character (default 'kei') when not given.",
        inputSchema: obj({ id: str("clip-… to replace one"), title: str("Japanese title"), character: str("Character id or 'kei'"), loop: { type: "boolean" }, length: { type: "number", description: "Seconds" }, fps: { type: "integer" },
            keys: { type: "array", items: { type: "object" }, minItems: 1 }, rest: { type: "object", description: "Optional: { bone: [x,y,z] }" }, exportMotion: { type: "boolean", description: "Also write it as a motion (VRMA) into one's own parts" } }, ["title", "keys"]) },
    { name: "fit_set", title: "Fit a character", description: "A character's fit (the file Kei uses too), merged into what it has unless replace: faces { <face>: [[expression, weight]] | null } for Kei's 16 faces (vocabulary_list faces), expressions { name: { label, morphs: [[shapeKey, w]], from: [[expression, w]] } } (own expressions from character_describe morphTargets), armSpread, seatOffset, accessoryScale, hands { left|right: { offset, rotation } }, wear { <wearable>: { attach, offset, rotation, scale } }, held { <prop>: { hand, offset, rotation } }, spring { stiffness, gravity, drag }, look { shade, outline, rim }.",
        inputSchema: obj({ character: str("Character id or 'kei'"), fit: { type: "object", description: "Fields (see description)" }, replace: { type: "boolean" } }, ["fit"]) },
    { name: "performance_save", title: "Save a performance", description: "A performance of one's own (me.workshop), made or replaced (same id): title, anchor { type: seat|stand|window|desk|bed|floor|walk, name: a place name or short name }, motion (a motion id, one clip) or motionPhases { start, loop, end }, expression, gesture (nod|tilt|shake), hold [{ prop, hand, offset, rotation }], wear [ids], talk { overlay }, scene (only in this room), or steps [{ anchor, motion, seconds, … }] with moves { walk, standUp, sitDown } for a sequence.",
        inputSchema: obj({ id: str("me.workshop/… or a short name"), title: str("Japanese title"), anchor: { type: "object" }, motion: str("Motion id"), motionPhases: { type: "object", description: "{ start, loop, end } motion ids" }, expression: str("Expression"), gesture: str("nod | tilt | shake"),
            hold: { type: "array", items: { type: "object" } }, wear: { type: "array", items: { type: "string" } }, talk: { type: "object" }, scene: str("Room id"), steps: { type: "array", items: { type: "object" } }, moves: { type: "object" }, loop: { type: "boolean" } }, ["title"]) },
    { name: "performance_delete", title: "Delete a performance", description: "Delete one of the user's own performances. Needs approval; can be undone.", inputSchema: obj({ id: str("me.workshop/… performance id") }, ["id"]), annotations: { destructiveHint: true } },
    { name: "mocap_status", title: "Ready for video motion?", description: "Whether Blender, the VRM Add-on and the MediaPipe Python are ready for making a motion from a video.", inputSchema: obj({}), annotations: { readOnlyHint: true } },
    { name: "mocap_video_to_vrma", title: "A motion from a video", description: "Make a motion (VRMA) from a video file on this computer (MediaPipe → Blender's VRM Add-on) on a character, into one's own parts. Runs programs: needs approval. Check mocap_status first.",
        inputSchema: obj({ video: str("Full path of the video"), character: str("Character id or 'kei'"), title: str("Japanese title"), start: { type: "number", description: "Seconds" }, end: { type: "number", description: "Seconds" }, loop: { type: "boolean" } }, ["video"]) },
    { name: "vocabulary_list", title: "Words for bindings", description: "What bindings can name: activities, Kei functions (open:…, perform:…), installed plugins' pages (action page:<plugin>/<entry>, title, enabled), roles, anchor types, Kei's 16 faces, humanoid bones.", inputSchema: obj({}), annotations: { readOnlyHint: true } },
    { name: "work_bind", title: "Connect a work", description: "Change a work's parts and bindings in one step, then check it: performances (the whole list) or addPerformances/removePerformances, rules { activity: performance | null }, objects { 'object.<name>' | 'item.<key>' | full id: function | page:<plugin>/<entry> | null } (the room is added to object./item. keys), roles { role: function | null }, wear [ids], look, time (hour) or resetTime, title, scene, character.",
        inputSchema: obj({ work: str("Work id"), performances: { type: "array", items: { type: "string" } }, addPerformances: { type: "array", items: { type: "string" } }, removePerformances: { type: "array", items: { type: "string" } },
            rules: { type: "object" }, objects: { type: "object" }, roles: { type: "object" }, wear: { type: "array", items: { type: "string" } }, look: str("Look id"), time: { type: "number", minimum: 0, maximum: 23.99 }, resetTime: { type: "boolean" },
            title: str("Japanese title"), scene: str("Room id"), character: str("Character id"), label: str("Japanese label for the history") }, ["work"]) },
    { name: "look_save", title: "Save a look", description: "scope 'mine': the project's own look (numbers over basedOn, tune { … } as Kei Render saves them). scope 'workshop': a look of one's own parts to share, look { …the look's fields, post / passes / materials naming .glsl files } with shaders { 'looks/x.glsl': text } (256 KB each). work: put it on that work too.",
        inputSchema: obj({ scope: { type: "string", enum: ["mine", "workshop"] }, id: str("Short name"), title: str("Japanese title"), basedOn: str("Base look id (mine)"), tune: { type: "object" }, look: { type: "object" }, shaders: { type: "object" }, work: str("Work id") }, ["title"]) },
    { name: "work_activate", title: "Show in Kei", description: "Make a work the one Kei Desktop shows (checked first; force: true shows it anyway). Changes Kei: needs approval unless the run has full permissions; can be undone.", inputSchema: obj({ work: str("Work id"), force: { type: "boolean" } }, ["work"]) },
    // ---- plugins for Kei Desktop, written here (kei://schema/plugin)
    { name: "plugin_list", title: "Plugins", description: "Plugins being written in the project (plugins/<id>), their builds (build/plugins/*.zip) and the plugins installed in Kei Desktop (enabled, grants, last error), and whether Kei Desktop's host is running.", inputSchema: obj({}), annotations: { readOnlyHint: true } },
    { name: "plugin_read", title: "Read a plugin", description: "A plugin's files, or one file's text (64 KiB at most). source 'installed' reads one installed in Kei (to learn from it).", inputSchema: obj({ id: str("Plugin id"), file: str("A file, e.g. main.py"), source: { type: "string", enum: ["work", "installed"] } }, ["id"]), annotations: { readOnlyHint: true } },
    { name: "plugin_save", title: "Write a plugin", description: "Write a plugin's files in the project (never in Kei): files { 'metadata.yaml': text, 'main.py': text, 'page.html': text, … }, remove [paths], or scaffold 'page' | 'background-activity' | 'stage-widget' to start from a working template. id like me.<name> (kei.* is Kei's). Undoable. Returns the check (plugin_validate) at once.",
        inputSchema: obj({ id: str("Plugin id, e.g. me.vinyl-companion"), name: str("Japanese name (scaffold)"), files: { type: "object", description: "path → full text" }, remove: { type: "array", items: { type: "string" } }, scaffold: { type: "string", enum: ["page", "background-activity", "stage-widget"] } }, ["id"]) },
    { name: "plugin_validate", title: "Check a plugin", description: "Check a plugin without running it: Kei's own manifest rules, Kei Desktop's page rules (icon ≤ 4 characters, title ≤ 80), the pages' CSP (no outside scripts, fetch, WebSocket…) and messages (kei:call actions, kei:stage on background pages), main.py's syntax and that ctx.register matches the actions. Each problem says where and how to fix it.", inputSchema: obj({ id: str("Plugin id") }, ["id"]), annotations: { readOnlyHint: true } },
    { name: "plugin_test", title: "Try a plugin", description: "Run the plugin's main.py in Kei's real worker with a fresh data folder: start it (the registered actions must match), make the calls [{ action, arguments }], stop it. Returns each result and event, and the traceback when it fails. Runs code: needs approval (or full permissions).",
        inputSchema: obj({ id: str("Plugin id"), calls: { type: "array", items: { type: "object" }, maxItems: 20 }, config: { type: "object", description: "Settings as _conf_schema.json defines them" } }, ["id"]) },
    { name: "plugin_build", title: "Pack a plugin", description: "Make build/plugins/<id>-<version>.zip (files at the root) after the check (force: anyway), and read it back with Kei's own installer check.", inputSchema: obj({ id: str("Plugin id"), force: { type: "boolean" } }, ["id"]) },
    { name: "plugin_install", title: "Put a plugin into Kei", description: "Install the latest build (or zip) into Kei Desktop — through its running host, else into its folder for the next start — and enable it with grants (default: its declared permissions without mcp.call, chat.ask, vision.describe, attachments.read; name those to grant them). Same version again: reinstall (data kept). Needs approval; can be undone. Then vocabulary_list shows its pages.",
        inputSchema: obj({ id: str("Plugin id"), zip: str("A file name in build/plugins"), enable: { type: "boolean" }, grants: { type: "array", items: { type: "string" } }, reinstall: { type: "boolean" } }, ["id"]) },
    { name: "plugin_uninstall", title: "Take a plugin out", description: "Disable and remove a plugin from Kei Desktop (its data kept unless retainData: false). Kei's own (kei.*) are refused. Needs approval; can be undone.", inputSchema: obj({ id: str("Plugin id"), retainData: { type: "boolean" } }, ["id"]), annotations: { destructiveHint: true } },
    { name: "checkpoint_create", title: "Checkpoint", description: "Remember the whole project now, to come back to with checkpoint_restore.", inputSchema: obj({ label: str("Japanese label") }) },
    { name: "checkpoint_list", title: "Checkpoints", description: "Checkpoints, newest first.", inputSchema: obj({}), annotations: { readOnlyHint: true } },
    { name: "checkpoint_restore", title: "Back to a checkpoint", description: "Bring every work, look and fit back to a checkpoint. Needs a person's approval (pending_approval).", inputSchema: obj({ id: str("Checkpoint id") }, ["id"]), annotations: { destructiveHint: true } },
    { name: "history_list", title: "History", description: "The last changes: who (studio = a person in Kei Studio, kei = a person in Kei Desktop, agent:… , cli:…), what, when.", inputSchema: obj({ limit: { type: "integer", minimum: 1, maximum: 100 } }), annotations: { readOnlyHint: true } },
    { name: "history_undo", title: "Undo", description: "Undo this agent's last change (refused if someone changed the same thing since).", inputSchema: obj({}) },
    { name: "proposal_status", title: "Approval", description: "Whether a proposal was approved, rejected, or still waits for the person.", inputSchema: obj({ id: str("Proposal id") }, ["id"]), annotations: { readOnlyHint: true } },
    { name: "mark_list", title: "Marks", description: "Marks a person put in Kei Studio: a pin on a part of a work or a character (Model, Scene or Render) with a comment saying what should change there. state: open (to do), fixed (an agent answered; the person checks), done (closed by the person). Each says the part (character bone, a worn or held thing, a placed item, a furniture piece, a clickable object, the room; mesh and material names) and the work or character.",
        inputSchema: obj({ status: { type: "string", enum: ["open", "fixed", "done", "all"], description: "Which (default open)" }, work: str("Only this work's marks") }), annotations: { readOnlyHint: true } },
    { name: "mark_get", title: "Read a mark", description: "One mark with the pictures the person saw (view: the whole picture with the pin or what was drawn; close: around it), the part, the point in metres (world, and in the part's own frame), for a drawn mark target.area (form box|free = a range round it, line = along it, arrow = move/turn it from its start toward its tip; corners = its points in m, size [w, h], length of a line/arrow, the parts it covers with their share, end = the part at an arrow's tip), the camera, the comment and later notes ('still wrong: …').",
        inputSchema: obj({ id: str("Mark id (mark-…)") }, ["id"]), annotations: { readOnlyHint: true } },
    { name: "mark_resolve", title: "Answer a mark", description: "Say what you changed for a mark (Japanese, short), after checking it with render_capture; or why it could not be done. The mark becomes 'fixed' and the person checks it; only the person closes it.",
        inputSchema: obj({ id: str("Mark id"), summary: str("What was changed (Japanese)") }, ["id", "summary"]) },
];

const RESOURCES = [
    { uri: "kei://project", name: "project", title: "Project", description: "Project summary", mimeType: "application/json" },
    { uri: "kei://library", name: "library", title: "Installed parts", description: "Rooms, characters, performances, motions, props, wearables, looks", mimeType: "application/json" },
    { uri: "kei://vocabulary", name: "vocabulary", title: "Shared words", description: "Activities, object roles, Kei functions, anchor types (what bindings may name)", mimeType: "application/json" },
    { uri: "kei://schema/work", name: "schema-work", title: "Work format", description: "Fields of a work entity", mimeType: "application/json" },
    { uri: "kei://schema/clip", name: "schema-clip", title: "Clip format", description: "A keyframed motion (entity kind 'clip') that clip_export writes as VRMA", mimeType: "application/json" },
    { uri: "kei://schema/plugin", name: "schema-plugin", title: "Plugin format", description: "How to write a Kei Desktop plugin that Kei accepts: metadata.yaml, main.py, pages (CSP), messages, templates", mimeType: "text/markdown" },
    { uri: "kei://validation/latest", name: "validation", title: "Last check", description: "The last validate result", mimeType: "application/json" },
    { uri: "kei://history", name: "history", title: "History", description: "Last 50 changes", mimeType: "application/json" },
];
const TEMPLATES = [
    { uriTemplate: "kei://entities/{kind}/{id}", name: "entity", title: "Entity", description: "One entity (data, rev, pins)", mimeType: "application/json" },
    { uriTemplate: "kei://captures/{id}/{angle}", name: "capture", title: "Captured picture", description: "A picture made by render_capture", mimeType: "image/jpeg" },
];

// The words bindings use (docs/sdk/DESIGN.md), and Kei's functions as Kei Desktop offers them now (offers.json).
function vocabulary(offers) {
    return {
        activities: ["agent.running", "agent.waiting", "agent.succeeded", "agent.failed", "focus.running", "focus.break", "reading.open", "conversation.thinking", ...((offers?.activities ?? []).map(a => typeof a === "string" ? a : a?.id).filter(Boolean))],
        roles: { "agent-console": "open:sessions", bookshelf: "open:reading", calendar: "open:focus", clock: "open:focus", settings: "open:admin" },
        functions: ["open:sessions", "open:focus", "open:reading", "open:admin", "perform:<performance id>", "none", ...((offers?.pages ?? []).map(p => p?.pluginId && p?.id ? `page:${p.pluginId}/${p.id}` : null).filter(Boolean))],
        anchorTypes: ["seat", "stand", "window", "walk", "desk", "bed", "floor"],
        bindings: "work.bindings = { rules: { <activity>: <performance id> }, objects: { <object id>: <function> }, roles: { <role>: <function> } }",
    };
}
const WORK_SCHEMA = {
    kind: "kei-work", format: 1,
    fields: {
        id: "string (entity id)", title: "string, Japanese, ≤ 60", scene: "room id (library scenes)", character: "'kei' or a character id",
        performances: "array of performance ids that may play (validate says which fit)", look: "look id (library looks, or a user look id)",
        bindings: "{ rules: { activity: performance }, objects: { objectId: function }, roles: { role: function } }",
        wear: "array of wearable ids worn all the time (optional)", time: "hour 0–23.99 for light, or absent for the real time (optional)",
        layout: "the room arranged for this work (optional; use layout_set): { pieces: { key: { at: [x,y,z], yaw, hidden } }, items: [{ key, prop, at | on + local, yaw, scale, label, role, action }] (label/role/action make it clickable in Kei: action like open:reading), places: { 'anchor.<type>.<name>': { at, yaw } | { removed: true } } }",
    },
    example: { kind: "kei-work", format: 1, id: "work-ab12cd34", title: "図書館で読書", scene: "author.library-scene/library", character: "kei", performances: ["author.reading-motions/read"], look: "universal.standard",
        bindings: { rules: { "reading.open": "author.reading-motions/read" }, objects: {}, roles: { bookshelf: "open:reading" } } },
};

const CLIP_SCHEMA = {
    kind: "clip (entity: edit_apply entity.put { kind: 'clip', id: 'clip-…', data })",
    fields: { title: "Japanese title", fps: 30, loop: "boolean", length: "seconds",
        keys: "[{ t: seconds, bones: { <VRM humanoid bone>: [x,y,z,w] normalized local rotation, rest = identity }, hips: [x,y,z] normalized hips position, expressions: { name: 0..1 } }]",
        rest: "{ <bone>: [x,y,z] local rest position } — required for export; Kei Model fills it. hips: [0, hipsHeight, 0] at least" },
    note: "Normalized rotations are the same for every VRM 1.0 character (VRM 0.x is turned to it). Positive x rotation of an upper arm moves it forward and down.",
};
const json = value => JSON.stringify(value, null, 2);
const textResult = (value, extra = {}) => ({ content: [{ type: "text", text: json(value) }], structuredContent: value && typeof value === "object" && !Array.isArray(value) ? value : { result: value }, ...extra });
const errorResult = error => ({ content: [{ type: "text", text: `${error.code ?? "error"}: ${error.detail ?? error.message ?? error}` }], isError: true });
const rpcError = (code, message) => Object.assign(new Error(message), { rpc: code });

// client: { call(method, params) } on Kei Studio's core. ensureRenderer(): starts Kei Studio unseen when nothing can draw
// (resolves to a note, or throws). log(text): to stderr.
function createMcp({ client: getClient, ensureRenderer = async () => { throw Object.assign(new Error("renderer_unavailable"), { code: "renderer_unavailable" }); }, readOffers = () => null }) {
    let client = null, clientInfo = null;
    const core = (method, params) => client.call(method, params);
    const tools = {
        project_info: async () => ({ ...(await core("project.info")), canDraw: (await core("providers.list")).includes("render.capture"), you: client.session?.actor }),
        library_list: a => core("library.list", { kind: a.kind }),
        entity_query: async a => { const list = await core("entity.list", { kind: a.kind }); const t = String(a.text ?? "").toLowerCase(); return { entities: t ? list.filter(e => e.id.toLowerCase().includes(t) || String(e.title ?? "").toLowerCase().includes(t)) : list }; },
        entity_get: a => core("entity.get", { kind: a.kind, id: a.id }),
        work_create: a => core("work.create", a),
        edit_apply: a => core("command.apply", { commands: a.commands, label: a.label, dryRun: a.dryRun }),
        validate: a => core("validate", { work: a.work }),
        room_describe: a => core("room.describe", { work: a.work, scene: a.scene }),
        room_make: a => { const { scene, ...spec } = a; return core("room.make", { scene, spec }); },
        play_interaction: async a => {
            let r;
            try { r = await core("render.play", a); } catch (error) { if (error.code !== "renderer_unavailable") throw error; await ensureRenderer(); r = await core("render.play", a); }
            const pick = r.images.length <= 8 ? r.images : Array.from({ length: 8 }, (_, i) => r.images[Math.round(i * (r.images.length - 1) / 7)]);
            const summary = { capture: r.id, performance: r.performance, click: r.click, trace: r.trace, video: r.video ? `kei://captures/${r.id}/video` : null, notes: r.notes };
            return { content: [{ type: "text", text: json(summary) }, ...pick.flatMap(i => [{ type: "text", text: i.angle }, { type: "image", data: i.data, mimeType: i.mime }])], structuredContent: summary };
        },
        package_build: a => core("package.build", a),
        character_describe: a => core("character.describe", { ref: a.ref }),
        reconcile_report: () => core("reconcile.report"),
        clip_export: a => core("clip.export", { id: a.id, loop: a.loop }),
        blender_run_script: a => core("blender.run", { code: a.code, blend: a.blend, timeoutMs: a.timeoutMs }),
        inbox_list: async () => ({ files: await core("inbox.list") }),
        inbox_import: a => core("inbox.import", a),
        workflow_start: a => core("workflow.start", { goal: a.goal, template: a.template }),
        workflow_status: async a => a.run ? core("workflow.get", { run: a.run }) : { workflows: await core("workflow.list") },
        workflow_step_begin: a => core("workflow.manual", { run: a.run, step: a.step }),
        workflow_step_done: a => core("workflow.complete", { run: a.run, step: a.step, summary: a.summary }),
        package_list: () => core("package.list"),
        package_install: a => core("package.install", { id: a.id, version: a.version }),
        package_rollback: a => core("package.rollback", { id: a.id }),
        layout_set: a => core("layout.set", a),
        checkpoint_create: a => core("checkpoint.create", { label: a.label }),
        checkpoint_list: async () => ({ checkpoints: await core("checkpoint.list") }),
        checkpoint_restore: a => core("checkpoint.restore", { id: a.id }),
        history_list: async a => ({ history: await core("history.list", { limit: a.limit ?? 20 }) }),
        history_undo: () => core("history.undo"),
        proposal_status: a => core("proposal.status", { id: a.id }),
        mark_list: async a => ({ marks: (await core("mark.list", { status: a.status ?? "open", work: a.work })).map(({ rev, ...m }) => m) }),
        mark_get: async a => {
            const { images = [], rev, ...m } = await core("mark.get", { id: a.id });
            return { content: [{ type: "text", text: json(m) }, ...images.flatMap(i => [{ type: "text", text: i.angle === "view" ? "view (the pin is the numbered ring)" : "close (around the pin)" }, { type: "image", data: i.data, mimeType: i.mime }])], structuredContent: m };
        },
        mark_resolve: a => core("mark.fix", { id: a.id, summary: a.summary }),
        workshop_list: () => core("workshop.list"),
        workshop_part_update: a => core("workshop.update", { id: a.id, patch: a.patch }),
        workshop_part_replace: a => core("workshop.replace", { id: a.id, file: a.file }),
        workshop_part_remove: a => core("workshop.remove", { id: a.id }),
        clip_create: a => core("clip.create", a),
        fit_set: a => core("fit.set", a),
        // motionPhases is the object form of motion (schemas keep one type per field, for every provider).
        performance_save: a => { const { motionPhases, ...rest } = a; return core("performance.save", { performance: { ...rest, ...(motionPhases && !rest.motion ? { motion: motionPhases } : {}) } }); },
        performance_delete: a => core("performance.delete", { id: a.id }),
        mocap_status: () => core("mocap.status"),
        mocap_video_to_vrma: a => core("mocap.make", a),
        vocabulary_list: () => core("vocabulary.list"),
        work_bind: a => core("work.bind", a),
        look_save: a => core("look.save", a),
        work_activate: a => core("work.activate", { work: a.work, force: a.force }),
        plugin_list: () => core("plugin.list"),
        plugin_read: a => core("plugin.read", a),
        plugin_save: a => core("plugin.save", a),
        plugin_validate: a => core("plugin.validate", { id: a.id }),
        plugin_test: a => core("plugin.test", a),
        plugin_build: a => core("plugin.build", a),
        plugin_install: a => core("plugin.install", a),
        plugin_uninstall: a => core("plugin.uninstall", a),
    };
    async function capture(a) {
        let note = null, r;
        try { r = await core("render.capture", a); } catch (error) {
            if (error.code !== "renderer_unavailable") throw error;
            note = await ensureRenderer();
            r = await core("render.capture", a);
        }
        const summary = { capture: r.id, work: r.work, title: r.title, performance: r.performance, angles: r.images.map(i => i.angle), notes: [...(note ? [note] : []), ...r.notes],
            resources: r.images.map(i => `kei://captures/${r.id}/${i.angle}`) };
        return { content: [{ type: "text", text: json(summary) }, ...r.images.flatMap(i => [{ type: "text", text: i.angle }, { type: "image", data: i.data, mimeType: i.mime }])], structuredContent: summary };
    }
    async function read(uri) {
        const text = async v => ({ contents: [{ uri, mimeType: "application/json", text: json(await v) }] });
        if (uri === "kei://project") return text(tools.project_info());
        if (uri === "kei://library") return text(core("library.list"));
        if (uri === "kei://vocabulary") return text(core("vocabulary.list").catch(() => vocabulary(readOffers())));
        if (uri === "kei://schema/work") return text(WORK_SCHEMA);
        if (uri === "kei://schema/clip") return text(CLIP_SCHEMA);
        if (uri === "kei://schema/plugin") return { contents: [{ uri, mimeType: "text/markdown", text: (await core("plugin.schema")).text }] };
        if (uri === "kei://validation/latest") return text(core("validation.latest"));
        if (uri === "kei://history") return text(core("history.list", { limit: 50 }));
        let m = /^kei:\/\/entities\/([a-z][a-z0-9-]*)\/(.+)$/.exec(uri);
        if (m) return text(core("entity.get", { kind: m[1], id: decodeURIComponent(m[2]) }));
        m = /^kei:\/\/captures\/(r-[a-z0-9-]+)\/([a-z0-9-]+)$/.exec(uri);   // pictures, frames (f0 …) and the video
        if (m) { const c = await core("capture.get", { id: m[1], angle: m[2] }); return { contents: [{ uri, mimeType: c.mime, blob: c.data }] }; }
        throw rpcError(-32002, `Resource not found: ${uri}`);
    }

    // One JSON-RPC message in; the answer (or null for a notification) out.
    async function handle(msg) {
        const answer = result => msg.id === undefined ? null : { jsonrpc: "2.0", id: msg.id, result };
        const fail = (code, message) => msg.id === undefined ? null : { jsonrpc: "2.0", id: msg.id, error: { code, message } };
        try {
            switch (msg.method) {
                case "initialize": {
                    clientInfo = msg.params?.clientInfo ?? null;
                    client = await getClient(clientInfo);
                    const asked = msg.params?.protocolVersion;
                    return answer({ protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0], capabilities: { tools: { listChanged: false }, resources: { subscribe: false, listChanged: false } }, serverInfo: SERVER, instructions: INSTRUCTIONS });
                }
                case "notifications/initialized": case "notifications/cancelled": return null;
                case "ping": return answer({});
            }
            if (!client) return fail(-32002, "Not initialized");
            switch (msg.method) {
                case "tools/list": return answer({ tools: TOOLS });
                case "tools/call": {
                    const name = msg.params?.name, args = msg.params?.arguments ?? {};
                    if (!TOOLS.some(t => t.name === name)) return fail(-32602, `Unknown tool: ${name}`);
                    try { const out = name === "render_capture" ? await capture(args) : await tools[name](args); return answer(out?.content && out?.structuredContent ? out : textResult(out)); } catch (error) { return answer(errorResult(error)); }
                }
                case "resources/list": return answer({ resources: RESOURCES });
                case "resources/templates/list": return answer({ resourceTemplates: TEMPLATES });
                case "resources/read": return answer(await read(String(msg.params?.uri ?? "")));
                case "prompts/list": return answer({ prompts: [] });
                default: return fail(-32601, `Method not found: ${msg.method}`);
            }
        } catch (error) { return fail(error.rpc ?? -32603, String(error.detail ?? error.message ?? error)); }
    }
    return { handle, close: () => client?.close?.() };
}

module.exports = { createMcp, TOOLS, RESOURCES, VERSIONS, INSTRUCTIONS, vocabulary };

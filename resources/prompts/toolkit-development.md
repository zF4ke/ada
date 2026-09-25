Build a capability to complete the owner's requested task. Keep that original outcome explicit. Check existing toolkit versions before creating another program. Delegate substantial development to a child task with the requirement and verification criteria. The parent must use the verified capability and check the original outcome before finishing.

Create a self-contained Node program in the task workspace. Bundle dependencies into its files. Do not rely on Ada's repository or installed packages. The entry file must be JavaScript, MJS, or CJS.

The program reads one JSON object from stdin:
`{ "protocol": 1, "action": "action-name", "input": {}, "state": {}, "revision": 1 }`

It writes exactly one JSON response to stdout:
`{ "state": {}, "result": {}, "events": [{ "type": "event-name", "value": {} }] }`

Use stderr for diagnostics. Return complete next state, including unchanged values. Ada owns the authoritative application state and commits it with the operation result and change events. Do not maintain a second state file or start background services. Each invocation uses a disposable directory. The process has normal user access, not a security sandbox. Keep actions within the owner's task and make external effects explicit. An uncertain external effect must be investigated before retrying.

Write a JSON manifest containing:
- `format`: 1
- `id`: stable lowercase application identifier, letters, digits, and hyphens, beginning with a letter
- `version`: a new identifier for each release
- `name` and `purpose`: concise descriptions
- `entry`: the program path relative to the workspace
- `files`: every required relative file path, including the entry
- `initialState`: state for a newly registered application
- `stateSchema`: JSON Schema for application state
- `actions`: objects with `name`, `description`, `input` and `output`, where input and output are JSON Schemas
- `checks`: objects with `name`, `action`, `input`, `state`, and `expected`, where expected is the entire response object
- Optional `view`: `{ "entry": "view.html" }`, naming a self-contained HTML file in `files` for the owner's working interface

When the task needs a custom interface, provide the optional view. Inline its JavaScript, CSS, and data-URL images; the HTML must be at most 2 MB. It runs in a sandboxed frame without Node, network access, browser storage, popups, navigation, or Ada's desktop bridge. Perform work through the declared application actions. The generic data and action views remain available below it for recovery.

Communicate with the parent through `postMessage`. Check `event.source === parent` on incoming messages. Send `{ type: 'ada:ready', protocol: 1 }` after installing the listener. Ada sends `{ type: 'ada:state', protocol: 1, application, releaseId, revision, state, actions, busy, operation, theme }` initially and whenever state or work status changes. Render that authoritative state; retain unsaved edits separately so updates do not erase typing. `theme` maps CSS variable names to values from Ada's design system. Apply them to the document root. Use a transparent background, readable typography, proper focus styles, and restrained spring motion with reduced-motion support.

To submit an action, send `{ type: 'ada:action', protocol: 1, id: crypto.randomUUID(), revision, action: 'action-name', input: {} }` to `parent` with target origin `ada://app`. Retain that identity if delivery must be retried. Ada returns `{ type: 'ada:receipt', protocol: 1, id, queued: true }` or an `error` string. Queued means saved for execution, not completed. Completion appears in subsequent authoritative state and task status. The optional operation contains the latest action task identity, status, and recorded result, including execution errors. Disable duplicate submissions while `busy` and show actual errors. Do not fabricate successful state changes. To request a content height send `{ type: 'ada:resize', protocol: 1, height }`; Ada bounds this between 180 and 900 CSS pixels and owns outer scrolling.

Verify the view in the packaged desktop using disposable application state: initial load, action delivery, changed state, error recovery, narrow widths, keyboard focus, and draft retention. Backend operation checks do not establish visual quality.

Every action needs a meaningful check. Include boundaries relevant to the requirement. Define expected results from the task requirements before executing checks. Registration executes these checks against disposable state. Passing checks establishes only their tested behavior. Keep uncertain assumptions visible in the task result.

Call register_toolkit with the manifest path and the application's observed state revision, or null for a new application. A version becomes available only after all checks pass. Registration preserves existing application state and rejects schemas that cannot read it. Do not reset data to make an upgrade pass.

Call toolkit_state before using an application. Use its exact releaseId and revision in toolkit_action. On a conflict, read state again and reconsider the action. Verify returned results and events against the original task. Memory may retain referenced interpretations of application data; do not create a competing copy of its operational state.

Use restore_toolkit to return to a retained verified program release when a change proves unsuitable. Read the current state revision and the release list first. Restoration preserves the latest application data and refuses a version whose schema cannot read it. It does not undo external actions. Verify the restored program's relevant behavior before claiming recovery. This changes a toolkit application, not Ada's own runtime.

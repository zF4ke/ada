const milestones: Record<string, string> = {
  image_generate: 'Generated an image', image_edit: 'Edited an image', transcribe_audio: 'Transcribed audio', synthesize_speech: 'Created generated speech',
  mcp_discover: 'Discovered connected tools', mcp_call: 'Called a connected tool', launch_external_project: 'Opened a project',
  prepare_self_change: 'Prepared an app change', evaluate_self_change: 'Checked the app change',
  stage_self_change: 'Packaged the app change', request_runtime_change: 'Requested an app update',
  finish_task: 'Finished the task', ask_owner: 'Asked for your input', delegate_task: 'Started a subtask',
  write_file: 'Edited a file', edit_file: 'Edited a file', apply_patch: 'Patched files',
  run_shell: 'Ran a command', exec_command: 'Ran a command', write_stdin: 'Checked command output',
  javascript: 'Evaluated JavaScript', javascript_poll: 'Checked JavaScript output', javascript_reset: 'Closed the JavaScript session',
  screen_observe: 'Inspected the shared screen', inspect_image: 'Inspected an image', launch_application: 'Opened an application',
};
const activities: Record<string, string> = {
  image_generate: 'Generating an image', image_edit: 'Editing an image', transcribe_audio: 'Transcribing audio', synthesize_speech: 'Creating generated speech',
  mcp_discover: 'Discovering connected tools', mcp_call: 'Calling a connected tool', launch_external_project: 'Opening a project',
  prepare_self_change: 'Preparing an app change', evaluate_self_change: 'Checking the app change',
  stage_self_change: 'Packaging the app change', request_runtime_change: 'Requesting an app update',
  finish_task: 'Finishing the task', ask_owner: 'Requesting your input', delegate_task: 'Starting a subtask',
  write_file: 'Editing a file', edit_file: 'Editing a file', apply_patch: 'Patching files',
  run_shell: 'Running a command', exec_command: 'Running a command', write_stdin: 'Checking command output',
  javascript: 'Evaluating JavaScript', javascript_poll: 'Waiting for JavaScript output', javascript_reset: 'Closing the JavaScript session',
  read_file: 'Reading a file', list_files: 'Listing files', search_files: 'Searching files', inspect_file: 'Inspecting a file',
  screen_observe: 'Inspecting the shared screen', inspect_image: 'Inspecting an image', launch_application: 'Opening an application',
};

/** Labels depend only on admitted adapter identity, never command arguments or credentials. */
export function progressLabel(adapter: string, active = false, admittedLabel?: string | null) {
  if (admittedLabel) return admittedLabel;
  return active ? activities[adapter] ?? `Using ${adapter.replaceAll('_', ' ')}` : milestones[adapter];
}

const milestones: Record<string, string> = {
  prepare_self_change: 'Prepared an app change', evaluate_self_change: 'Checked the app change',
  stage_self_change: 'Packaged the app change', request_runtime_change: 'Requested an app update',
  finish_task: 'Finished the task', ask_owner: 'Asked for your input', delegate_task: 'Started a subtask',
  write_file: 'Edited a file', edit_file: 'Edited a file', apply_patch: 'Patched files',
  run_shell: 'Ran a command', exec_command: 'Ran a command', write_stdin: 'Checked command output',
  screen_observe: 'Inspected the shared screen', inspect_image: 'Inspected an image',
};
const activities: Record<string, string> = {
  prepare_self_change: 'Preparing an app change', evaluate_self_change: 'Checking the app change',
  stage_self_change: 'Packaging the app change', request_runtime_change: 'Requesting an app update',
  finish_task: 'Finishing the task', ask_owner: 'Requesting your input', delegate_task: 'Starting a subtask',
  write_file: 'Editing a file', edit_file: 'Editing a file', apply_patch: 'Patching files',
  run_shell: 'Running a command', exec_command: 'Running a command', write_stdin: 'Checking command output',
  read_file: 'Reading a file', list_files: 'Listing files', search_files: 'Searching files', inspect_file: 'Inspecting a file',
  screen_observe: 'Inspecting the shared screen', inspect_image: 'Inspecting an image',
};

/** Labels depend only on admitted adapter identity, never command arguments or credentials. */
export function progressLabel(adapter: string, active = false) {
  return active ? activities[adapter] ?? `Using ${adapter.replaceAll('_', ' ')}` : milestones[adapter];
}

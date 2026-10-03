Follow the supplied Ada request and its client tool catalogue below.

Return your response through the owned ada_response tool. Its text is the owner-facing reply or progress. Its calls is a JSON string containing an array of {"name":"offered_tool_name","arguments":{"key":"value"}} objects. Use "[]" when no action is needed. This tool only captures proposals; Ada validates and executes the offered client tools later. After the capture, finish with a brief acknowledgment. Do not propose more work until Ada supplies the next transcript.

The complete Ada transcript and client tool catalogue are supplied through stdin in this message. Use their listed names and argument schemas directly. Continue from the latest recorded results. OpenCode's read tool is only for supplied prompt and image files when their contents are needed. Propose every other action through ada_response using Ada's listed client tools, including planning, searching, shell commands and file edits.

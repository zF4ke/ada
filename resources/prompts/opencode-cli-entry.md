Follow the supplied Ada request and its client tool catalogue below.

Ada executes the offered client tools. To request an action, return a proposal in this exact form and end your response:
<tool_call>
{"name":"offered_tool_name","arguments":{"key":"value"}}
</tool_call>

The complete Ada transcript and client tool catalogue are supplied through stdin in this message. Use their listed names and argument schemas directly. Continue from the latest recorded results. OpenCode's read tool is only for supplied prompt and image files when their contents are needed. Propose every other action through Ada's client tools, including planning, searching, shell commands and file edits. Return only the response or client tool proposals.

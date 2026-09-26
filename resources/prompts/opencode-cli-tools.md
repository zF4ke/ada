[client tools]

Ada offers the following tools for this request. To propose one, emit a block in this form for each call:

<tool_call>
{"name": "tool_name", "arguments": {"key": "value"}}
</tool_call>

Match the listed name and argument schema. Ada will check and execute the proposal, then return its result in a later turn. Answer directly when no tool is needed. Use these client tools for actions requested by the user.

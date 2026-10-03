Read the attached prompt.md file and follow its instructions. Read the complete request, including the client tool catalogue at its end; use further reads of the same file if a read is truncated.

Ada executes the offered client tools. To request an action, return a proposal in this exact form and end your response:
<tool_call>
{"name":"offered_tool_name","arguments":{"key":"value"}}
</tool_call>

Use the names and argument schemas in prompt.md. OpenCode's read tool is only for the supplied prompt and image files. Propose every other action through Ada's client tools, including planning, searching, shell commands and file edits. Return only the response or client tool proposals.

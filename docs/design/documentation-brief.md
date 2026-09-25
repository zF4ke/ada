# Final documentation requirements

The owner requested comprehensive documentation alongside the final presentation diagrams. The repository README is the starting point and links to multiple focused pages.

Explain every implemented feature and capability, why it is useful, and how to use it. Include setup and configuration, everyday chat and quiet notes, tasks and delegation, memory and retrieval, evidence and corrections, model choices and cost controls, imports and images, browser and desktop interaction, recovery and checkpoints, the personal toolkit, and self-improvement where implemented. Cover the actual desktop controls and practical examples, including dismissal, later retrieval, task deadlines, Stop, Pause, and resumed work.

Provide architecture and pipeline pages for understanding the code. Connect the final diagrams to the relevant concepts, modules, stored records, and flows. Explain both the normal path and what happens on cancellation, model failure, restart, stale evidence, and uncertain external effects. The owner should be able to follow a request across the system without reconstructing the design from scattered implementation notes.

Use concise wording within a comprehensive structure. Move technical depth into linked pages rather than making the README one long reference dump. Preserve the distinction between current capabilities, known limits, experimental access, and future possibilities. Do not present fixture tests as live provider or account verification.

Finish this pass after implementation and the final verification, alongside the diagrams. Check commands, paths, links, screenshots, and examples against the built application. Supersede outdated proposals and diagrams explicitly; preserve useful research and decision history without making it the onboarding path.

## Manual structure

The final README should introduce Ada, state its verified capabilities and limits, give the shortest working setup path, and link to the manual. Organize the manual around what the owner wants to do:

- Getting started: installation, first launch, connecting a model, and the first useful interaction.
- Everyday use: navigation, notes, discussion, dismissal, history, attachments, and keyboard controls.
- Getting work done: tasks, deadlines, concurrent work, delegation, steering, Pause, Stop, and continuation.
- Remembering and learning: retained sources, interpretation, retrieval, relationships, corrections, feedback, and deletion.
- Models and spending: choosing routes, free and paid access, vision, embeddings, usage, and cost uncertainty.
- Tools and integrations: files, processes, imports, browser interaction, screen interaction, and supported personal programs.
- Recovery and maintenance: storage locations, checkpoints, restore, updates, and troubleshooting.
- Understanding Ada: the complete system map, request and learning pipelines, module responsibilities, and links into the code.
- Extending Ada: adding tools, prompts, providers, and programs, plus the implemented self-improvement workflow.

Split or combine pages where the implemented system warrants it. Avoid empty pages for planned capabilities.

## Coverage and verification

Maintain a feature-to-page checklist during the final pass. Reconcile it against the implemented desktop controls, server capabilities, and accepted issue requirements so less visible capabilities are not omitted.

For each capability, explain its purpose, a realistic example, the steps to use it, the visible result, and any relevant limits or failure recovery. Explain automatic behavior too, including what triggers it and how the owner can inspect or change it. Keep technical implementation details in linked architecture pages.

Walk through the documented examples against an isolated built application. Verify that control names, screenshots, commands, and outcomes agree with the shipped version. Check all internal links and diagram references. Mark account-dependent or unverified examples explicitly rather than implying they were exercised.

The diagrams and manual must explain the same system. Use consistent names and link each major diagram component to its detailed page. A reader should be able to start at the README, learn ordinary use, and then follow the full implementation without needing the original conversation.

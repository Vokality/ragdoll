# Extensions in the conversation

This page describes how Lumen saves and shows what extensions and connections add to the conversation. Extension authors should start with the [public guide](./site/extensions/conversation.md). MCP Apps are covered in [Connections](./connections.md#apps).

## What is saved

| Item | Saved in the conversation | Rebuilt or kept elsewhere |
| --- | --- | --- |
| View from an extension | Extension ID, view ID, parameters, label and icon | The panel, from `open(params)` |
| View from a connection | Connection, tool, `ui://` address, arguments and result | The page, from the server |
| Question | The request, the answer and the extension’s private `state`, inside the tool execution | Nothing |
| Reference | Title, kind, icon and the text the model received | The live item, in the extension |
| Attachment | ID, name and type | The file, in Lumen’s data folder |

The renderer never receives a question’s private `state` or a reference’s text.

## Views

`ToolHistoryService` saves a result and its view in one change. `ConversationViewService` opens each view the renderer shows, publishes its state as it changes and closes it when it leaves the visible conversation. Reloading an extension reopens its views. Actions go through the same `slotActionRequestSchema` and `dispatchSlotAction` as cards, addressed to the view ID.

## Questions

1. A tool returns `inputRequired`, or `ExtensionManager` finds that a `destructive` tool has no approval yet. Tools from the built-in extensions (Character, Tasks, Working List and Notes) are approved in advance for turns the user started.
2. Lumen saves the question with the tool execution and ends the turn. Later calls from the same round are not run.
3. The answer is checked against the question and saved once. A second answer is refused.
4. The same tool runs again with the answer and its `state`. The model then sees one finished call.

Skipping a question or choosing **Don’t allow** completes the call as failed, with the reason. Sending a new message closes open questions. A restart keeps them. An event turn has no user to ask, so a tool that asks there fails. Advance approval doesn’t apply there either, so a background turn can’t delete a task or a note.

## Live context

`LiveContextService` adds what is on screen to each turn’s instructions as data: the open card, then the state reported by [apps](./connections.md#apps), then the state channels of enabled extensions. Each source is limited to 2,000 characters and the whole to 8,000. A flash card’s answer stays out until the user reveals it. Nothing here is saved in the conversation.

An extension that doesn’t answer within 1 second is left out of that turn.

This content is sent to the model provider with every turn, so extensions must keep secrets out of panels and state channels.

## References and attachments

Typing `@` calls `search` on every provider, waits up to two seconds and shows six results from each. When the message is sent, Lumen calls `read`, keeps up to 8,000 characters and saves that text, so the history stays accurate if the item changes. An item that is gone stops the message from being sent and the draft stays in place.

A message can hold 10 references and five files. Images are PNG or JPEG up to 10 MB. The renderer scales them down to 2,048 pixels and removes photo metadata. Text files can be 64 KB. The main process checks the contents again. Each turn sends the five newest images and up to 100,000 characters of attached text. Clearing the conversation deletes the files.

## Notifications

A notification opens its card when selected. `slotId` picks the card, and defaults to the extension’s only one. The registry checks that the extension owns it. The system can refuse to show a notification, and Lumen then tells the user in the chat window. Extensions aren’t told, so keep anything the user must see on the card too.

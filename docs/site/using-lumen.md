# How to use Lumen

Choose a character, ask for help in chat and open cards to work with the results. You can switch tools without leaving the conversation.

## Choosing a character

Open **Settings → Appearance** to choose Pixel, Milo, Zia, Dr. Pip, or Maple. Select a color theme below the portraits. Each selection saves automatically. Try **Wink**, **Talk**, **Nod**, or **Shake** in the preview without sending a chat message. Talk animates the mouth and hands without playing audio.

<img class="app-shot" src="./public/screenshots/lumen-appearance.png" width="450" height="720" alt="Appearance previews Dr. Pip with four expression controls, five character portraits and four themes.">

## Chat and controls

| Key or control | Action                                                                         |
| -------------- | ------------------------------------------------------------------------------ |
| Enter          | Send the message                                                               |
| Shift+Enter    | New line                                                                       |
| Cmd/Ctrl+K     | Focus the composer                                                             |
| @              | Pick a note, task or other item to attach                                      |
| Paperclip      | Attach images or text files. You can also paste or drop them                   |
| Stop           | Cancel the current reply, and any running tool work that supports cancellation |

When you scroll up to read earlier messages, **Jump to latest** takes you back to the newest reply and resumes following the conversation.

### Attach files and items

Type `@` and part of a name to attach a note, a task or a flash card deck. Lumen sends its current text with your message. You can also attach up to five PNG or JPEG images or text files. Images can be 10 MB and text files 64 KB. Lumen removes location and camera details from photos. PDFs aren’t supported.

### Answer questions and approve actions

Sometimes Lumen needs a detail or your approval to continue. A form or an **Allow** button appears in the conversation. Answer it, or choose **Skip** or **Don’t allow**. The question stays if you restart Lumen. Sending another message closes it. Notes and tasks are deleted as soon as you ask, without a second question, and can’t be restored.

Messages render Markdown: emphasis, lists, quotes, code blocks, tables, and task lists. Images in a message appear as links; Lumen doesn't load remote images on its own. Web search sources show up as pills under the reply.

A spinning globe beside your character means Lumen is searching the web. Longer extension actions show their own icons in the same spot. Try “Show me a mountain landscape as you draw it.” With Canvas open, a pencil traces the first outline of each edit. Export SVG saves the complete drawing even during playback. Turn on reduced motion in your system settings for still icons and instant updates.

Short questions get a direct answer. For longer work, the model may send a quick acknowledgment first, do the work, and then post the result. The loading indicator stays on until the turn is over.

If Lumen shows **Offline**, you can still write a draft. Send it when you reconnect. If a reply stops midway, [check what was saved](./troubleshooting.md#a-reply-was-interrupted) before repeating the request.

## Features included with Lumen

| Feature           | Try asking                                                |
| ----------------- | --------------------------------------------------------- |
| Tasks             | "Show my tasks and add 'Book a haircut.'"                 |
| Reminders         | "Remind me at 3 pm to call the dentist."                  |
| Scheduled actions | "Check the flight price again tomorrow at 9."             |
| Working list      | "Show the five emails I should reply to."                 |
| Notes             | "Write a weekend itinerary as a note instead of in chat." |
| Focus timer       | "Start a 25-minute focus timer."                          |
| Flash cards       | "Create five flash cards for basic Spanish greetings."    |
| Tic-tac-toe       | "Let's play tic-tac-toe."                                 |
| Canvas            | "Draw a simple house on the canvas."                      |
| Web search        | "Find a recent NASA update and summarize it."             |
| Weather           | "Will I need an umbrella in my saved city?"               |
| Habit companion   | "Add a weekday habit to read a page."                     |
| Virtual garden    | "Water my garden."                                        |
| Daily briefing    | "What should I focus on today?"                           |
| Character         | "Smile," "wink," or "tilt your head."                     |

Character, Tasks, Working List, and Notes are always on. Pomodoro, Canvas, Flash Cards, Tic-Tac-Toe, Weather, Habit companion, Virtual garden and Daily briefing can each be switched on or off under Settings → Extensions → Features, and the agent can only use the ones that are on. Focus sessions can last up to 180 minutes and breaks up to 60.

For tic-tac-toe, click a square or name it in chat: “top left.” For flash cards, answer on the card or ask Lumen to quiz you in chat. In chat, a card you miss comes back later in the same review. You can also ask Lumen to correct, rename or delete cards and decks. It asks before deleting.

## Extension library

Open **Settings → Extensions → Extension library**.

- **Discover** searches the signed catalog by name, description or publisher. Filter by category, then select a listing to review its publisher, version, preview when available, and declared access. Choose **Install** to run the extension. Only install code you trust. Extensions can’t read files on this computer, but they can send what you share with them to any public server.
- **Installed** lets you configure or switch off a package while keeping its saved data. **Remove** asks you to confirm and deletes its local package files, including extension storage. Reinstall from Discover if you change your mind.
- **Updates** checks each package separately. Review release notes and declared access before updating a marketplace extension. Direct installs track GitHub releases independently.

<img class="app-shot" src="./public/screenshots/lumen-extension-library.png" width="450" height="720" alt="The Lumen extension library showing search, categories and installed marketplace extensions.">

The eight optional extensions arrive preinstalled and work without downloading packages on first launch. Some features, such as live forecasts, need internet access. Lumen preserves your switches and local data when moving from older versions. Removing an extension keeps it off your device after restart.

**Install from GitHub** is for testing trusted releases outside marketplace review. It doesn't publish the extension. **Submit an extension** opens the [submission guide](https://github.com/Vokality/lumen-market-place#submit-an-extension). You can also read [how to package and distribute an extension](./extensions/distribution.md).

## Optional companions

Open **Cards** to use any companion directly. All four start enabled. Turning a companion off in **Settings → Extensions → Features** stops its tools, card and background activity. Saved data and reminder preferences stay on this device for when you turn it back on. Notifications start off and require Lumen to be running with system notifications available.

### Weather

Search for a city or postal code and select a match, or ask Lumen in chat to save, switch, list or remove saved cities (up to five; Lumen asks before removing one). Use **Places** to switch among saved cities, remove a city or enable rain and storm notices. Open **7 days** or **Hourly** for the next week or 24 hours in the city’s time zone. Notices cover precipitation in the next four hours. Check official warnings for hazardous conditions.

Search sends the text you enter to [Open-Meteo](https://open-meteo.com/). Forecast requests send the selected coordinates. The default service is for [non-commercial use](https://open-meteo.com/en/terms). Place names come from [GeoNames](https://www.geonames.org/). [Saved forecasts remain available offline](./troubleshooting.md#the-weather-looks-out-of-date).

### Habits

Add a daily routine, then select it to choose weekdays, weekends or specific days of the week. Tick the box to record today and select it again to undo. Rest days preserve your streak. You can also ask Lumen to add a habit on specific days (such as Monday, Wednesday and Friday), rename a habit, change its days or remove it. Renaming keeps your streak, and Lumen asks before removing. The optional 9 am reminder only fires when something is due.

### Virtual garden

Choose a planting spot and select **Plant here** or **Grow next**. Select a plant to see how many steps it needs, or open the question mark for the care guide.

Water once per local day. Completing tasks, focus sessions, flash card reviews or habit check-ins while the garden is enabled also adds growth. Three steps bloom a flower and five flowers fill a meadow. New meadows keep your flower count. There’s no penalty for time away.

### Daily briefing

See summaries from Tasks, Weather, Habits and Garden in one card. **Plan my day** prepares a message you can edit before sending it to your model. The optional 8 am reminder runs locally. Both scheduled reminders use device time and can catch up within the same hour after wake.

## Tasks and reminders

Ask Lumen to add a task, or to remind you about something: “Remind me at 3 pm to call the dentist.” If you don’t give a time, Lumen saves the task and asks for one. Choose **Skip** to keep the task without a reminder. A reminder belongs to a task, so it appears on the Tasks card with everything else you have to do.

Select a task on the card to set, change or turn off its reminder, or choose **Start task** to focus on it. Reminders can repeat daily, on weekdays or weekly. Tick a repeating task to move it to its next day. Once nothing is left for today it waits under **Later**.

When a reminder is due, Lumen sends a notification that opens the card. The task stays under **Due** until you finish it or change its reminder. Reminders use your device’s clock and only arrive while Lumen is running. If your computer was asleep or Lumen was closed, you get one notification when you’re back and the task says **Missed**.

## Ask Lumen to do something later

A reminder is for something you have to do. When Lumen should do the work itself, ask for that: “Check on that again tomorrow at 9” or “Summarize the space news every Friday at 8.” If you don’t give a time, Lumen asks for one before saving. Actions can repeat daily, on weekdays or weekly, and Lumen keeps up to 20.

At that time Lumen does the work, posts the result in chat and sends a notification. It can search the web, use your connected services and add tasks or notes. It doesn’t delete tasks or notes or take a step that needs your approval. It tells you what’s waiting instead, and you can ask it to go ahead in chat. If you schedule something like that, Lumen says up front that it will ask you first. If you asked to hear only about a change, such as a lower price, it stays quiet when there isn’t one. It still tells you when it couldn’t check.

Open **Settings → Scheduled** to see what’s planned, read the instructions Lumen saved or cancel an action. You can also ask “What have you got planned?” or tell Lumen to change or cancel one. Clearing chat keeps your scheduled actions.

Actions run only while Lumen is open and online, and each run uses your AI key. If Lumen was closed, asleep or offline, it runs the action once when it’s back and says it’s late. If a run fails, Lumen notifies you and keeps the action so you can choose **Try again**.

## Notes and the working list

Notes is for writing you want to keep: plans, summaries, drafts. Ask Lumen to save something as a note, then open Notes from the Cards folder in the toolbar. Pick a title to read the note, and use All notes to go back to the list. Note bodies are plain text with line breaks kept, and the list puts the most recently updated note first.

You can keep up to 40 notes. Titles can be 80 characters and bodies 4,000. Ask Lumen to update a note to change its title or body. Ask Lumen to open a note to see it in the conversation. Delete removes a note permanently. Notes survive restarts, closing the card, and clearing chat history; only the currently open note resets to the list on restart.

The working list is a short snapshot of up to five things to handle next. Tick a row when it’s done, or ask Lumen to. It stays on the list until you remove it. Choose **Discuss in chat** to have Lumen pick up that item. Clearing the list only clears the snapshot here. The emails or other items it pointed to stay where they are.

## Cards and actions

Open **Cards** and select a card, or ask Lumen to show it. Use Tab to move between cards. Escape closes the folder and returns focus to Cards. While a card is open, the character shrinks to a miniature in the card's top-left corner. Use the diagonal arrows beside Close to enlarge a card or restore its size. The conversation and composer stay available. Lists and documents scroll independently of chat.

Opening and closing a card only changes what's on screen. "Close the timer card" hides the timer and leaves it running; to end it, ask Lumen to stop the timer.

**Clear** on the working list and **Clear all** for completed tasks take effect at once. Choose **Undo** in the card to bring the items back. It stays available until the list next changes.

The agent can read and change an extension's state whether or not its card is open, and you can use the card's buttons yourself at any time.

## Settings

Settings opens as a compact menu. Pick a section to open it; Back or Escape goes up one level. Unsaved memory edits, connection drafts, and the extension install URL are kept while you move around inside Settings and discarded when you close it.

| Section                        | What it controls                                           |
| ------------------------------ | ---------------------------------------------------------- |
| About you                      | Saved memory and check-ins                                 |
| Scheduled                      | What Lumen will do later                                   |
| Appearance                     | Character and theme                                        |
| Connections                    | MCP services, sign-in, and agent access                    |
| Extensions → Features          | Extensions that can be turned off                          |
| Extensions → Integrations      | Extension settings and sign-in                             |
| Extensions → Extension library | Installing, updating, configuring, and removing extensions |
| AI provider                    | OpenAI or Grok, and their API keys                         |
| Chat data                      | Clearing the conversation and its tool history             |

Connections and extensions are separate. [Connections](./mcp/index.md) are MCP servers. The extension library installs packages written against the [extension contract](./extensions/index.md).

## History and cancellation

Lumen saves every message and the outcome of every tool call. The agent uses that history to recall what it did, but the history is a record of the past. A remote service may have changed since.

Stop cancels what hasn't happened yet. Anything that already finished stays done. If your message is still waiting for a scheduled action to finish, Stop puts it back in the message box and the action carries on. If a tool was interrupted and its outcome is unknown, check the result yourself before asking Lumen to run the change again. Clearing chat history leaves your tasks, notes, drawings, scheduled actions, and remote data in place.

## Where data goes

Conversation history, settings, and extension data stay on your computer. Provider keys and connection credentials are stored encrypted. The parts of the conversation and the tool results the agent needs, including note text when a tool reads it, go to your model provider (OpenAI or xAI). So do the files and items you attach, the contents of the open card and a short summary of what your extensions report, such as the timer. Connected services receive the tool calls addressed to them. Lumen needs a network connection to reach the model.

## Your name and personal memory

Tell Lumen what to call you, and mention preferences or routines you want it to remember, for example "Call me Sam. I prefer short focus sessions." It keeps your name and two kinds of memory on your computer.

Working memory holds up to 50 facts that are useful across your current conversations. When it's full, the least recently used fact moves to long-term memory, which has no size limit. Durable details such as birthdays go straight to long-term memory. Rather than sending the whole archive with every message, Lumen keeps a short model-written summary of long-term memory and looks up individual facts when it needs them.

Settings → About you lists working memory under **Used in every chat**, and long-term memory with its summary under **Used when relevant**. You can edit a fact, move it between working and long-term memory, or delete it. The summary is regenerated during the next agent turn after a long-term change; if that fails, the facts are still saved and the summary is retried later.

To remove something, ask Lumen to forget it or open Settings → About you → Edit memory. Clearing chat doesn't touch this profile. Saved memory is sent with future requests to your model provider, but it's stored separately from the conversation. Lumen is instructed not to save secrets or sensitive details. Skipping the name question during onboarding doesn't lock you out of anything.

## Check-ins and character reactions

Click the character in chat or focus it and press Space to see a wink or nod without sending a message. The character reacts while Lumen works, when a turn succeeds or fails, and when a timer ends. If you asked for a specific expression during a turn, that expression wins over the usual end-of-turn reaction. Between reactions the character breathes, sways and swings its arms. It stands still while another window has focus, or when reduced motion or energy saver is on.

When a timer ends, Lumen may post a short message about it. Once you've done something useful in the app, coming back after 15 minutes or more away can also trigger a check-in, at most once every four hours. The agent stays quiet if it has nothing worth saying, and a check-in never starts a task or timer by itself.

To turn off timer and focus check-ins, switch off Occasional check-ins in About you. Timer desktop notifications and scheduled actions aren't affected. Stop cancels an onboarding message or check-in the same way it cancels a normal reply.

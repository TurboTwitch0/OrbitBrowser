# Orbit Browser

Orbit is a browser workspace with Home, Study, and Workshop spaces. Save websites as tabs, filter tabs in the sidebar, and drag them into place on the canvas. You can also edit journal entries, change the study plan, save library readings, and keep notes on the idea board. The address bar and home search field open results inside Orbit.

[Open Orbit Browser](https://orbitcloudbrowser.vercel.app/)

The app stores workspace data and settings in this browser. The ambient background follows your device's reduced motion setting and can be turned off in Workspace settings. Focus radio generates audio on the device and starts when you press Play. Workspace settings can export and import notes, and can reset saved quiz progress after you confirm. **Saved in this browser** lists each saved item, its size and the total site storage, including cached app files and downloaded AI models.

**Notes backup** in Workspace settings exports your notes, answer tabs and Canvas cards as JSON. Import accepts files up to 16 MiB and 500 entries, subject to the free space in your browser. A backup preserves title-only notes, full text, source links and plan steps. If another window has changed a note, export your edits before reloading. Orbit checks for conflicting edits before updating a saved note or bookmark. An unsaved bookmark stays in its form if the browser refuses the write.

## Search and open tabs

Start typing in either search field. **Ctrl K** or **⌘ K** focuses the address bar. Use **↑** and **↓** to move through grouped suggestions, **Enter** to choose, and **Esc** to dismiss. Enter a public domain such as `example.com`, an open tab title, a Space name, a question, or a topic. Orbit supplies HTTPS for a bare domain. The website menu also lets you save the link in the current Space.

Try `how to fix a bike chain`, `Minecraft videos` or `pizza near me` and press **Enter**. **Search the web in Orbit** lists public pages in the browser pane. Choose a title to open it there, or **Open site** to visit the original in another tab. Type another query in the source address bar. **Back in browser** returns to your results and scroll position. **Summarize results** picks lines from the first five titles and excerpts on this device. It links each point to its page.

After submission, Orbit sends the public search to [Mwmbl](https://mwmbl.org/) and can try [Wiby](https://wiby.me/) if needed. Local filters, saved text and chat history stay out of these requests. Orbit keeps result lists in memory. Reopening a search after reload can repeat that lookup. **Browse Web → Off** or **Privacy Center → Online search and hosted AI** disables online lookups. Matching saved articles remain readable offline.

Refreshing a search keeps its earlier links on screen until new results arrive. If you enter a search offline, Orbit shows passages from saved articles on this device. Opening a match takes you to the passage in Reader. Reconnect and choose **Retry web search** or submit the query again to look online. Reconnecting or reloading alone won’t send a search you entered offline.

Weather, prices, sports and news searches link to public pages. Check the date on the original page for the latest information. For nearby places, include a city or choose **Find on Google Maps**. Orbit does not request your location.

When a page takes time to load, you can read its search excerpt right away. **Stop loading** keeps the excerpt. On recognized homepages, such as Minecraft or Khan Academy, **Search Orbit for …** looks up the site name in a new set of results. This option sends only the public name when you choose it.

### Watch a video

Try `solar eclipse videos` and select **Find videos on Wikimedia Commons**. Only this button sends the topic to Commons. It lists up to six public videos with their sizes and links to the original credits. Choose one, then press **Play video**. Use **Source and license** to check the author and terms. **Back in browser** restores the list.

Paste a YouTube watch, Shorts, live or share link, or a public Vimeo video address. Choose **Load YouTube player** or **Load Vimeo player** to contact the provider, then press Play in its player. The player receives the video ID, Orbit’s domain and, for YouTube, a supported start time. Loading a player does not confirm that the video can stream. For sign-in, network, regional or rights restrictions, use **Open on YouTube** or **Open on Vimeo**. **Close player** stops the session. Returning to a tab requires another click to load the player.

For a direct public WebM, MP4 or Ogg video, Reader checks the response headers. Playback uses your browser’s codecs and the file server must allow cross-origin media access. Reader never proxies the video. Orbit does not save streams for offline use.

Results stay attached to the input. Orbit matches names and domains across Spaces, including small spelling errors such as **litlte observations**. Common typos such as **transalte** also show a **Did you mean** group with the corrected question and any matching tabs. **Related searches** come from your own recent queries, and **Saved readings** searches the full text kept in each offline copy. Selecting a passage opens the saved copy at that match, even when the same site is already open in Web view. Type **@** to choose an agent. Try **15% of 200**, **32F to C**, **100 USD to EUR**, **define recursion**, or **python for loop**. Use the copy icon beside an instant answer, or press **Enter** to keep it in the conversation. Code examples are displayed as text.

Math, units, common programming examples, number base conversion (**1010 binary to decimal**, **255 to hex**), Roman numerals (**2024 in Roman numerals**, **XIV to number**), element lookups (**atomic number of gold**, **symbol for iron**, **element with atomic number 79**) and the built-in glossary run locally. In Auto mode a currency query can refresh the European Central Bank reference table. The amount stays on the device. The displayed date identifies the rate used, including cached rates when offline. An explicit single-word definition request outside the glossary can send that word to the Free Dictionary API after a short typing pause. Turn **Browse Web** off in Ask Turbo AI to disable these online lookups.

Use **20% off $85**, **percent change from 75 to 90**, **days until July 4**, **days between 2026-12-19 and 2027-01-01**, **what date is 30 days from today**, **what’s today’s date**, **time in London** or **3 pm in Tokyo to Chicago** for an immediate offline answer. Calendar questions also accept natural forms such as **how many days are left until January 1** and **what is the date 5 days from today**. Include a date such as **on 2027-01-15** for future time conversions. Orbit uses the device’s calendar and time zone database. It flags times skipped at a clock change and shows both interpretations of an ambiguous time.

Combine **in:study**, **is:note** and a phrase to search Study. Try `find notes in Study about "lake visit"`, `folder:"Field notes" after:2026-03`, `title:"Travel plan"`, `is:reading site:example.org` or `is:highlight catalyst`. Dates use UTC and include the specified day, month or year. Quoting a phrase keeps the words together. Other filters include **is:bookmark**, **is:canvas**, **is:document**, **is:web** and **tag:revision**. These filters stay on this device. A matching passage can open at the highlighted text.

Use **is:chat** with a topic to find a reply saved by either conversation. Open it to read or copy the saved answer without resubmitting the question. Use **Esc** to return to search. The recent search menu supports deleting an entry with **Shift Delete**, clearing older searches and clearing the full list. Saved searches have separate controls.

Choose **Search with sources** for a reference answer or **Ask Turbo AI** for a question. If an eligible public question from a browser search field gets no reference answer, Orbit can show web results automatically. If an index is busy or has no matches, you can retry or open the same query on Google or DuckDuckGo. The **Images**, **Videos** and **News** links open your preferred engine in a new tab. Choose the engine in Workspace settings.

Recent public queries are kept locally, up to 20. Hover over a recent item and choose **×**, use **Shift Delete** on the selected item, or tap the delete control on a touchscreen. **Clear all** removes recent suggestions from both fields. Dashboard conversations, saved notes and browser tabs are separate.

Select the Orbit logo to open **Orbit Today** for the current Space. Quick access shows three local or browser tabs, prioritizing recent work in that Space. A desktop shortcut on the horizon returns to the latest one. Below it, Orbit Today lists unfinished tasks and recently saved notes from real workspace data, plus a few suggested questions for Turbo AI. The suggestions adapt to the Space and to the notes and tasks you have. When saved quiz answers exist, the **Study progress** panel shows accuracy, streak, answers, due reviews and a seven-day activity row with one dot for each day. On the Study space, the start page adds **Study tools** with quick actions for the coach, due reviews, the review schedule and a 30-minute session, plus **Today’s plan** with times and subjects, **Subjects** with accuracy bars and due or missed tags, **Coming reviews** for the next seven days, **This week** with real answers, accuracy, active days and a change against the week before, and **Study shelf** with built-in books and offline reading and highlight counts.

The source browser has independent tab histories. Drag the divider or use its arrow keys to resize the workspace. The layout controls swap, expand or hide the pane. **Resume browser** returns to the Space, tab, panel layout, Canvas view and conversation position you left. Reader View remembers the scroll offset per history entry. **Save offline** keeps up to 12 public HTTPS readings on this device, each limited to 90 paragraphs and 120,000 characters. Orbit labels shortened copies. Unsaved articles need a connection after reload. On phones, searches and directly entered addresses use the full view. Choose **Back to workspace** and **Resume browser** to switch without losing your reading position. In that view, **Ctrl K** or **⌘ K** focuses the visible source address.

Closing the pane can keep the active embedded website running in its sandbox to preserve an unfinished form. Close the individual tab to unload it. Browser isolation prevents Orbit from recovering private fields or the internal scroll position of another website after a full reload. Orbit notes, journal entries, planner drafts and saved Canvas tasks live on this device.

Before embedding a site, Orbit checks its public response, including redirects. If X-Frame-Options or CSP blocks embedding, Orbit automatically displays public text in Reader View when possible. A site description, a search excerpt or a saved copy carries its own label. Use **Links on this page** to follow public links in the same tab. On directory pages with links and no readable paragraphs, this list opens automatically. **Back in browser** restores the list and its position within the session.

For interactive pages, sign-in and verification, open the original site in a separate tab. On supported home pages such as Google and YouTube, type a term and choose **Search** to send it to that site, or **Search in Orbit** for web results here. You can also switch to **Reader** if a browser reports a blank frame as loaded.

Select text and choose **Highlight** to save a quote on this device. Open **Highlights** to locate it, add or edit a note, or remove it. Notes also appear with the highlight on Orbit Today.

### Find and edit Canvas cards

In either search bar, type `is:board` for boards, `is:card forecast` for card titles and text, or `is:task` for unfinished tasks. Try `show my unfinished canvas tasks` or `is:task folder:"Garden project"`. Selecting a task opens its board and focuses the checkbox. Press **Space** to complete it. Save a reusable search with `save filter is:task`, then find it under `show my saved filters`. Ordinary queries leave the board store alone.

On Canvas, **Ctrl F**, **⌘ F** or **/** opens **Find on board**. Use the arrow keys and **Enter** to jump to a match, including cards outside the current view. The outline can filter open tasks or expand the search to all boards. **0** fits the board around the visible editor.

If another window has changed a board, **Save a copy** keeps both versions. A failed save keeps a draft in the current tab. Retry or export it before closing or reloading. If Orbit can only read part of an older board, save the visible cards as a separate copy to preserve the original. On an external image card, **Load image** contacts the displayed host. Only use trusted links. A host that blocks anonymous previews may refuse the image.

### Manage sources and browsing sessions

Press **Alt Shift M**, choose the tab count beside open sources, or type `manage tabs` in either search field. Try `Move my biology tabs to Study`, `Show duplicate tabs` or `Save tab session called Field Lab`. Commands stay on this device and open a preview. Use **Details** to move a tab, assign it to a group or change its order without dragging. Cleanup only offers bulk closure for identical addresses in the same space. Active and pinned copies stay open during duplicate cleanup.

Use **Alt Shift T** to reopen the last closed source. **Recently closed** keeps ten entries with their navigation histories. The manager keeps up to 20 named sessions and 12 snapshots. **Open** adds a saved session when it fits. **Replace tabs** asks for confirmation and saves a recovery copy before closing the current tabs. **Restore points** keeps the last 40 sets closed or replaced in the manager. Use **Save offline** in Reader for the article text itself. Website forms cannot be recovered after closing their tabs.

## Orbit AI Dashboard

Open [Ask Turbo AI](https://orbitcloudbrowser.vercel.app/#orbit-dashboard) or choose **Search with sources** on Orbit Today. Type **@** in a search or AI field. The AI composer also has a button for the agent list. Pick an agent and type a prompt. Click the pill or press Backspace in an empty field to remove it.

| Agent | What it does | Example |
| --- | --- | --- |
| @Research | Streams public references and shows the passages used | What is a lunar eclipse? |
| @Summarize | Selects important sentences from a page, a previous answer or pasted text | Summarize this page |
| @Code | Looks up MDN Web Docs or uses the loaded local model for code questions | Array.map |
| @Study | Creates cited study notes and questions with answers you can reveal | Photosynthesis |
| @TabManager | Locates tabs and notes in the current or named Spaces on this device | Find notes in Study |
| @Compare | Compares two or more topics with passages and a table; supports follow-ups like **Which one has more moons?** and **What about Jupiter?** | Compare Earth and Mars |
| @Planner | Builds focus sessions, prioritizes unfinished tasks and organizes a Space into a Canvas plan | Organize my Study space |
| @Writer | Fixes spelling and grammar and adjusts tone (formal, casual, concise) on this device | Make this more formal: we dont know if its gonna work |
| @Math | Solves linear equations with visible steps and a check | Solve 2x + 3 = 11 |
| @Organizer | Turns a finished answer or your tabs into an ordered checklist with time boxes | Organize this into a checklist |
| @FactCheck | Checks each claim against the cited passages and marks it supported, unclear or not found | Fact-check these findings |
| @Teacher | Explains a concept in small steps with an example and one practice check | Teach me photosynthesis step by step |
| @Brainstorm | Generates grouped options and names a first step (uses the on-device model) | Brainstorm names for a study app |
| @Presentation | Builds a slide outline with speaker notes from checked findings; empty slots are marked as gaps | Create a presentation outline from this |
| @Translator | Translates text and explains tone and formality (uses the on-device model) | Translate hello into Spanish |
| @DataAnalyst | Parses pasted CSV or number lists and computes count, average, median, range and spread | Analyze: rain\n3\n7\n11 |
| @Critic | Reviews text with counted checks and quotes the exact problem sentence | Critique this text |

**Coordinated requests.** One request can use several agents in order. For example, **Research renewable energy, compare the options, fact-check the findings, and create a presentation outline.** runs four real steps. Earlier steps share the sources they collect, so later steps do not look up the same topic again. The **Coordinator plan** lists every step with its agent, status, source count and output. Each step has **Edit**, **Run again**, **Save to Notes** and **Send to Canvas**. **Stop** cancels the request, a failed step says why, and no step reports progress before it starts.

Try **Summarize what I have open in Study** or **Turn my open tabs into a Canvas plan**. Expand the completed steps above a response to review its activity. Open a match to jump to it. The current Space, tab and note contents stay on the device for these lookups. Only pages already read in Orbit can contribute their public text. The browser cannot read the contents of other browser windows or signed-in frames.

Ask **What can you do?**, **Show help** or **Give me examples** in either chat for a short guide to the features on this device. It needs no model or network call.

**Copy** copies an answer with its references. **Save to Notes** makes an editable note. **Send to Canvas** adds a card and brings it into view. Open a plan card to check off tasks or jump to the related tabs. **New tab** opens a saved answer in the original Space. Choose a numbered citation to read its source, or **Open sources in tabs** for the full list. Select a follow-up chip to keep exploring. **Stop** cancels a request and restores the prompt. **Export chat** downloads the current conversation as Markdown with its public source links. **Clear chat** removes the conversation from this browser after you confirm. Saved notes and Canvas cards stay. Open Orbit windows listen for chat changes. If the browser blocks a deletion, Orbit keeps the original item visible and reports the failure.

With **Browse Web** set to **Auto**, public topics go to the appropriate source. Wikipedia supplies reference passages, MDN supplies developer documentation, Hacker News supplies recent technology stories and Crossref supplies scholarly results. TurboStocks shows daily closes and historical data from Yahoo Finance. Reference answers show excerpts as the sources arrive. Comparisons such as **Compare Earth and Mars** search both subjects and retain the source for each passage. Choose **Quiz me on Mars** to practice recall using the Mars passage you just read. Short, repeated lookups can reuse results for one minute.

Select **Browse Web → Off** to use only the on-device model for general questions. Choose **Load local model** to install the selected model. The default Lite download is about 162 MB. Later loads can use the saved files. Replies stream from the local worker. Calculations, tab lookups and summaries of available text work without downloading the model. No hosted model key is needed for these features.

### Check the evidence for an answer

Try **What supports the second claim?**, **Show both sides of claim 2** or **Quote source 1** after a sourced reply. Both chats use the saved excerpts for these questions and keep the original source numbering. A quotation must appear in the linked excerpt. Orbit flags missing or conflicting evidence. Check the original page for context and more recent information.

### Ask about a passage

Try **What do my Study notes say about catalysts?** followed by **What about temperature?** or **Make that shorter**. Ask **Show my highlights**, **What have I highlighted?** or **What do my highlights say about the atmosphere?** to recall saved Reader quotes and notes on this device; the answer lists matching quotes, notes and page titles without a network call. Ask **Quiz me on my highlights**, **Quiz me on my highlights about cells** or **Make a multiple-choice quiz from my highlights** to turn saved quotes into a fill-in-the-blank quiz with the quote as context; answers save to Study progress like other quizzes. Ask **Quiz me on my notes**, **Quiz me on my Study notes**, **Quiz me on my notes about Biology** or **Make a multiple-choice quiz from my notes** to build practice questions from saved Notebook notes. Wrong answers show the note sentence, and **Read passage** opens the saved note. Open a result to check its source. In Reader View, select a paragraph and choose **Ask** to limit answers to the selection. Choosing **Ask** without a selection attaches the page. If the passage lacks an answer, **Check the full page** can use more text. In Auto mode this can send the public page URL to Reader. Your question and selection stay on your device. Remove the attachment with **×** to return to your previous draft. On phones, **Resume browser** brings back the Reader pane.

After a public reference search, try **Summarize the second source** or **Compare it with Mars**. Orbit reuses cited Wikipedia excerpts. In Auto mode it can retrieve more of the article for a missing detail or search the other topic in a comparison. Follow-ups such as **Which one has more moons?**, **How many more?**, **What about Jupiter?**, **Put all three into a comparison table**, **Show your sources** and **Compare its height with the Burj Khalifa** compare only numbers found in the cited passages, show the evidence and never invent a fact when a passage is missing. Answers render Markdown tables, ordered lists, quotes and links.

Try **How tall is the Eiffel Tower?** followed by **How wide is it?**. Orbit looks for evidence of the requested dimension and can show the width of the base separately from the tower's height. Choose the numbered citation to check the passage in context. These answers use text matching and can miss relevant passages. Reader uses bounded excerpts, so details in long articles may fall outside the available text. A changed page or a removed tab may no longer have the original passage.

### Practice and plan

- Choose **Quiz me on those passages** or **Start quiz**. Type a missing word or number and press Enter to check it. Use **Hint**, reveal an answer, or review only the questions you missed. After an answer, Orbit shows the full sentence from the passage so you can check the context.
- Choose **Multiple-choice exam** in study notes to pick from three or four real options. Options come only from other answers in the same quiz or words from the same passage. Use **Type answers** to switch back during a question. Both modes save progress the same way. When a round ends, every missed question lists the correct answer, the answer you chose, and a **Read passage** link. Type **Make a multiple-choice exam on photosynthesis**, **Practice exam on cells** or **Quiz me on those passages in multiple choice** to start the exam directly. A cited article is reused when it is already open in the answer.
- Ask **Review my due questions**, **Review my missed questions** or **Make a multiple-choice quiz from my missed questions** in Ask Turbo AI to start a quiz from saved results without another search. Each subject keeps its own progress, and saved passage links stay available. Orbit Today suggests **Review due questions** when saved questions are due.
- Ask **What should I study next?**, **What do I need to review?**, **What’s due for review?** or **What are my weak topics?** to get a short plan from saved quiz results on this device. The coach lists each subject with accuracy, due reviews and missed questions, then suggests the next quiz. Ask **Show my study progress**, **How am I doing in photosynthesis?**, **What’s my streak?**, **How many questions have I answered?**, **When is my next review?** or **Show my review schedule** for real totals, per-subject results, missed questions, streak, the next scheduled review and a day-by-day list of coming reviews. **What should I study today?**, **How should I study today?** and **Plan my study session** combine saved quiz results with the sessions in your planner for today, and work from the planner alone before the first quiz result. Ask **How long will my review take?**, **How long should I study today?** or **Estimate my study time** for the minutes in today’s planner plus a rough review-time estimate from real due counts, clearly labelled as a guide at about 1 minute per question. Coach answers also offer follow-up buttons such as **Review my due questions**. It works in Ask Turbo AI and the standalone Turbo AI chat without a model or network call.
- Ask **What’s left in Workshop?** to see unfinished tasks, then **Fit those into 25 minutes**. Try **Fit that into 15 minutes** to change the budget, **Prioritize the important things** or **I only have 20 minutes**. **Send to Canvas** saves the steps, links and time estimates. The card updates the minutes left as you complete steps. You can also type **Save that plan to Canvas** or **Save that to Notes** in chat.
- After finding notes, ask **Explain the hardest concepts**, **Make a quiz from those**, **Give me hints** or **Create a revision plan based on what I got wrong**. Try **Create a 30-minute study session**, **Quiz me on everything I learned today**, **Organize my Study space** or **Continue where I left off**.
- The Study tab in Orbit Today shows a **Next step** card from real data. It picks due reviews first, then missed questions, today’s planner sessions, saved notes or saved highlights. Study tools include **Quiz my notes**, **Quiz my highlights** and **Explain a mistake**. Each subject row has a **Practice** button that starts a quiz on that subject.
- Ask **Explain my mistake**, **Why did I get that wrong?** or **Why was I wrong about cells?** to see the saved question, the correct answer and the saved passage sentence or note that supports it. A **Start quiz** button retries the same question. Ask **What did I get wrong?** or **Show my missed questions** for a short list with the correct answers. These answers use only saved data on this device, with no model or network call.
- Ask **How was my study week?** or **Show my weekly report** for real answers, accuracy, active days, the best day, the strongest subject and the subject to focus next. The report also compares the week with the week before, and the **This week** panel on the Study tab shows the same numbers.
- Ask **What do my notes say about mitochondria?** or **Search my notes for …** to find the saved note sentence that matches. Ask **What do my notes say?** to list your saved note titles. The answer shows the note title, folder and the matching sentence, or says plainly that no note matches.
- Local answers about your workspace, Reader attachments and quiz scores stay in the current session. Explicitly saved notes, cards and tabs use this browser’s local storage.

### Memory

Memory is optional and stored only in this browser. Open **Memory** in the Ask Turbo AI header to turn it on or off, add an item, or edit and delete saved items. You can also say **Remember that I prefer short answers with examples**, **What do you remember?** or **Forget about …** in either Ask Turbo AI chat. Only explicit requests are saved. Orbit rejects recognized password, API key, token and payment patterns. Keep credentials out of Memory. Preferences and workflow habits apply to every local model question on this device. Other saved items apply when they match the current question. Memory is never sent to Groq or a search provider.

### Recall saved chats

Ask Turbo AI and the standalone Turbo AI chat keep conversations on this device. Try **What did I ask about photosynthesis?**, **Search my chats for train fares**, **Remind me what you said about the water cycle** or **What were we talking about?** to find an earlier answer without a model or network call. Recall reads only chats saved on this device. Private answers, such as page questions, memory replies and recall replies, stay out of saved conversations and recall. Orbit filters recognized password assignments, tokens and payment patterns from search and chat inputs. It rejects links with recognized secret parameters, including encoded access tokens, before saving a URL or requesting Reader text. These checks cannot detect every secret. Keep sensitive data out of prompts, bookmarks, notes and exported files.

### Optional semantic search

Choose **Semantic search** in Ask Turbo AI and enable it while online. The first setup downloads up to 47 MB, including the shared runtime and a quantized [MiniLM model](https://huggingface.co/Xenova/all-MiniLM-L6-v2) at a pinned revision. This is separate from loading the general chat model.

Try **What do my notes say about travel costs?** or **is:note travel costs** to find a note about train fares. Matches are suggestions, so check the highlighted passage. The model compares up to 48 candidate snippets per query. The lookup runs in a worker on the device. Model files can be cached for offline use. The worker discards its in-memory vectors after three minutes of inactivity. **Turn off and remove model** clears the search model cache and leaves the shared runtime available for local chat.

## TurboAgents

Open **TurboAgents** from Orbit Today, find it in the address bar, or visit `/orbitbrowser/` in a production build. App Finder searches the 38-project TurboUniverse catalog and supports follow-up requests about its results. The directory also includes TurboUniverse AI Studio and an independent PrometAI link. It opens each app at its original destination. OrbitBrowser does not send conversations to these apps or access their accounts.

**Search** looks up reference articles without a model, sign-in, or API key. Select **Search with sources** from Orbit Today or open `/orbitbrowser/#turbo-search` and type a question. OrbitBrowser highlights a relevant passage when it finds one and shows its source. For follow-up questions that refer back to a topic, OrbitBrowser includes the earlier topic in the query to Wikipedia. If the lookup fails, **Search the web in Orbit** opens a results tab and **Search the wider web** opens the configured search engine separately. Looking up new articles requires internet access. You can reopen prior reference answers from this browser's history while offline.

Open **Screen** in TurboAgents to choose a tab, window, or screen through your browser's picker. Select **Read visible text** to read one frame, or choose a screenshot on a device that cannot share its screen. English text recognition runs on the device. The app loads its recognition files on demand. You can review, edit, or copy the result. **Use in private chat** ends sharing and opens a separate chat that clears when you leave. Try **Show screen text**, **Count words**, or **Find** and a word from the screen (for example **Find water**) immediately. Other screen questions use your chosen on-device model. Screen images and private chat messages stay out of saved history and cloud requests.

Choose **Workspace Actions** and type something like **Open Study**, **Open Canvas**, **Share my screen**, **Search photosynthesis**, or **Save note: Review chapter 2**. Review what OrbitBrowser plans to do, then choose **Run action**. Search is prepared in the Search box for you to submit. Notes go to Workshop's idea board. Calculator, focus plans, and checklists also work through Workspace Actions and use no model.

Open **Computer** to choose a folder on your device in a browser that supports folder access, such as Chrome or Edge on desktop. You can also select a single text file. Preview supported text files, then select a passage to discuss in a private on-device chat. **Workspace Actions** accepts commands such as **List files**, **Read file notes.txt**, and **Create file ideas.md: My next project**. Review the folder, file name, and text before running the action. The browser may ask for write permission when creating a file. Creation is limited to new `.txt` and `.md` files in the selected folder. File previews and action drafts stay in memory. Choose **Disconnect** or leave TurboAgents to drop the folder connection. Computer actions work offline without a model or Groq key.

Use **Find in folder** in Computer to look for a phrase in supported text files, or ask Workspace Actions to **Find meeting notes in files**. Results include line numbers and open directly in the file preview. Searches inspect a limited number of files at the top level of the chosen folder. Queries and results stay on your device.

Choose **Ask Turbo AI** from Orbit Today or open `/orbitbrowser/#turbo-ai` to start an on-device chat. Simple questions such as **What is 12 × 7?** use the calculator immediately. **Lite** runs SmolLM2 135M on the CPU and downloads about 162 MB the first time. It works without WebGPU and is best for short, simple prompts. **Standard · CPU** runs Qwen2.5 0.5B without a GPU. It downloads about 542 MB and uses more memory than Lite. **Standard · WebGPU** uses a separate 297 MB build. If the hardware check blocks WebGPU, choose **Use Standard on CPU** or **Use Lite**. Switching never downloads a model on its own. Hardware WebGPU inference still requires verification on a compatible device.

The row also shows the space the model needs and the free space the browser reports. A cancelled download resumes from the saved files, and a damaged file can be repaired without downloading everything again. A running reply shows its speed after it ends. **Reply length** and **Creativity** set the longest reply and how varied the wording is. Both models use recent messages for follow-up questions and need HTTPS or localhost. Changing the model keeps your typed prompt. A loaded model unloads after ten minutes with the tab hidden. On a production build, wait for the app to confirm that the model is saved before disconnecting. Reopen the same site in the same browser profile and select **Load offline model**. **Unload model** frees memory and keeps the saved files. **Remove download** deletes the saved model files from this browser after a second press. Clearing site data or moving to a different site address requires downloading it again. See [docs/local-ai.md](docs/local-ai.md) for compatibility, integrity checks and recovery.

On a short screen, expand the model row above the message box to change reply settings. Press Escape or return to the message box to collapse the controls. When a reply stops or a connection fails, the standalone chat restores your prompt and discards the incomplete reply. **Regenerate** keeps the last complete answer on disk until a new one is ready.

**Quick tools** and **App Finder** work from the cached site without downloading a model. Open **Tools** to calculate an expression, plan a focus session, or turn notes into a checklist. You can also enter `/calc`, `/focus`, or `/checklist` in the chat box. Drafts stay in this browser tab and are kept separately by conversation and reply mode. Workspace Actions drafts stay in memory only and clear when the page reloads. Use **Export chat** in the history sidebar to download the current conversation as Markdown with its public source links. Export is hidden for private screen and file chats.

Lite uses [SmolLM2](https://huggingface.co/HuggingFaceTB/SmolLM2-135M-Instruct) with Transformers.js. Standard uses [Qwen2.5](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct) with either [Transformers.js on the CPU](https://huggingface.co/onnx-community/Qwen2.5-0.5B-Instruct) or WebLLM on the GPU. Runtime license notices ship with the site in `/licenses/`.

### Optional online AI for a supervised deployment

GroqCloud requires direct account holders and API users to be 18 or older. If an eligible adult project owner operates OrbitBrowser as a separate app, they must review the [Groq Services Agreement, especially sections 2, 3.1, and 6.3](https://console.groq.com/docs/legal/services-agreement), and meet the privacy and consent requirements that apply to the deployment.

If eligible, deploy the **full repository** to a Vercel project you control. In that project's encrypted server environment settings, set `GROQ_API_KEY`, a randomly generated `TURBO_CHAT_ACCESS_CODE`, and `TURBO_CHAT_ADULT_OPERATOR_APPROVED=true` only after the operator reviews the requirements. Redeploy so the server function receives the new settings. Keep keys in the server's environment. Do not paste provider keys into chat or any frontend field. For local testing with a private `.env.local` file, start the server with `node --env-file=.env.local node_modules/vite/bin/vite.js --host 127.0.0.1 --port 3000`.

When the server is configured, select **Groq** and enter the deployment's site access code. It remains in memory for the current tab. Recent messages from that online chat are sent to Groq when you send a message. Avoid putting personal details in online prompts. Changing a conversation's reply mode starts a new chat so existing messages stay with their original mode. The deployed project does not create provider accounts or keys.

The catalog snapshot comes from [TurboUniverse's public catalog](https://github.com/TurboTwitch0/TurboUniverse/blob/8cdb80c62f9316c20083a956eb1d9489eea6a16d/server/catalog.json). Source and verification details are recorded in `src/turbo-catalog.json`.

## Run locally

Use Node.js 22.12 or newer.

```sh
ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci
npm run dev
```

Open the address shown by Vite. Use Ctrl or Command + Shift + K to open the canvas. The Vite development and preview servers mount the same reader and reference functions as Vercel.

### Offline lessons and local writing tools

Ask **What can I study offline?** in either chat to browse 28 built-in lessons. Try **Offline lesson on gravity**, **In one sentence**, then **Quiz me on this**. The dashboard records graded attempts for spaced review when storage is available. In standalone chat, **Show answers** reveals a key for self-checking. These short guides are built into Orbit and work without a model. Use search with sources for a research question.

Try **Rewrite this politely: Bring the report.**, **Sort numbers in descending order: 4, 18, -2**, or **Turn this into a checklist: Book tickets; pack bags; check in**. Put each item on its own line to keep punctuation inside it. These tools work on the pasted text and leave notes untouched.

## Verification

The [web search review](docs/audit/2026-12-28-web-search.md) covers 21 live searches, page access restrictions, a provider outage, offline recovery and a two-window navigation fix.

The [December 28 workspace review](docs/audit/2026-12-28-workspace.md) covers board recovery, local task search, claim attribution, browser checks and real offline replies.

The [December reliability audit](docs/audit/README.md) includes mobile screenshots, performance measurements, and the checks for lost edits and private chat data. The [follow-up mobile measurements](docs/performance/2026-12-26-follow-up.md) cover cold startup, saved sessions, search and the first drawer open. The [local model report](docs/local-ai.md#offline-reply-comparison) includes the complete replies from the same 20 prompts on three configurations.

```sh
npm test
npm run test:eval
npm run test:reliability
npm run test:evidence
npm run test:search-bench -- --out /tmp/orbit-search.json
npx playwright install chromium
npm run test:browser
npm run test:offline
npm run test:updates
npm run test:live
```

The browser suite starts an isolated local Vite server and uses deterministic web responses. `npm run test:live` is a post-deploy smoke check against https://orbitcloudbrowser.vercel.app/ (or pass another base URL to `node scripts/smoke-live.mjs`). It checks the app shell, published assets, real web results, local filter rejection, reference citations, Reader API shape, cross-origin rejection and Turbo AI availability. When hosted AI is not configured, the chat POST must return a safe JSON error instead of replying. If Chromium is already installed, set `CHROMIUM_EXECUTABLE_PATH` to its executable instead of downloading another copy. Tests cover blocked pages, renderer recovery, timeouts, agent selection, cancellation, note search, scoped Reader questions, quiz scoring, Canvas plans after reload, citation reuse, history deletion and reduced motion. The automated suite requires no model downloads.

**npm run test:offline** runs the production build in Chromium. It checks the installed service worker, disconnected reload, Reader, both chats, recovery from failed model deletion, screenshot OCR and text-file privacy. It also fills a separate disposable profile to the browser’s local storage limit and checks that note edits recover when space becomes available. Its Home script measurement includes module preloads. The separate background cache for offline use adds more traffic.

**npm run test:updates** runs a local server that changes releases during an isolated browser session. It checks interrupted installs, damaged responses, metadata recovery, rolling updates, offline startup, cache migration, unchanged runtime reuse and stalled navigation. No weights are downloaded.

**npm run test:model** is optional. In a temporary Chromium profile it verifies interrupted download recovery, selective repair, runtime repair, offline generation, cancellation and removal. It requires fresh generation records from both chats. Run **npm run test:model -- cpu** for Standard on CPU, or **npm run test:model -- standard** on a machine with working WebGPU. This checks whether generation completes. Review the answer separately for quality.

For layout, offline, update and model checks, set `ORBIT_TEST_BROWSER=firefox` or `ORBIT_TEST_BROWSER=webkit` after installing the matching Playwright browser. See [cross-browser checks](docs/mobile/README.md#cross-browser-checks) for setup. Each optional model run downloads a new copy. The Firefox and WebKit model checks cover regular setup and the offline flow. Chromium also intercepts individual requests from the download worker to test transfer failures and repairs.

**npm run test:local-ai** is optional. It runs eight fixed prompts in disconnected Chromium, checks each saved reply against fresh model statistics, scores topic, length, format and repetition, and writes `evals/local-ai.json`. Use **npm run test:local-ai -- cpu** for Standard on CPU, or **npm run test:local-ai -- gpu** for Standard on a machine with hardware WebGPU. Add `--extended --strict` for all 20 development questions and a failing exit code for any missed check. Inspect the recorded replies for accuracy. The automated rubric covers a small set of examples.

Run **npm run test:semantic** for the optional integration check. This builds the app, downloads MiniLM in a disposable Chromium profile and checks online and offline matches, both search fields, passage highlighting and model removal. To try it manually, add a sentence about train fares to Little observations and enable Semantic search. Reload with the network disconnected, search for **is:note travel costs** and check the highlighted match.

**npm run test:reliability** checks 94 offline cases against fixed answers or synthetic passages. Unexpected network calls and any failed case fail the command. The saved results are a regression check on these tasks, separate from model quality and live provider availability.

## Build and host

```sh
npm run build
npm run preview
```

The build output is in `dist/`. Deploy the repository root with its `vercel.json`, including the Node functions in `api/`. A static-only upload omits the reader and streaming endpoints.

The build writes `orbit-version.json` with the Git commit, the entry filename and hashes of the worker and precache list. To compare an entire deployment to the current clean commit, run `ORBIT_EXPECTED_COMMIT="$(git rev-parse HEAD)" ORBIT_VERIFY_ASSETS=1 npm run test:live`. This downloads every listed static file, including the optional browser runtimes. The normal smoke check downloads the entry and checks the public reference stream as well as the app shell and APIs. No access code or model weights are needed.

`node scripts/verify-playback.mjs` opens the live app in isolated Chromium profiles, plays MDN’s small public WebM and MP4 examples, checks that each video advances past half a second and closes the player. Set `LIVE_URL` to target another running deployment. Add `--youtube` or `--vimeo` to try the providers’ public demo players. These optional checks fail when provider access or streaming is blocked. `node scripts/mobile-audit.mjs --browser-pane` runs the local layout checks with deterministic fixtures after a build.

- `POST /api/orbit-reader` receives the public HTTPS address without its fragment. It checks every DNS result, connects to a validated IP using the original TLS hostname and validates each redirect. It never sends browser credentials. Public HTML and plain text responses can include text, title, embedding policy and up to 20 public HTTPS links. The parser resolves relative links from the final URL. It never follows the extracted links. For supported public video formats, the endpoint reports the MIME type and closes the stream. Each fetch allows four redirects and up to 1.2 MB of text. Reader keeps up to 90 paragraphs and 24,000 characters, or 48,000 characters for a detected MediaWiki article. If a limit cuts a page short, Reader includes a notice and a link to the original page.
- `POST /api/orbit-sources` accepts a public topic and a reference or code lookup. It returns newline-delimited JSON progress and source records, up to five results. It uses fixed provider endpoints.
- Both functions apply same-origin browser checks, per-instance limits on work and requests per client, and request timeouts. They return non-cacheable responses. For larger deployments, enforce quotas across instances at the hosting edge.

### Workspace privacy and recovery

Open **Workspace settings → Open Privacy Center** to control history, drafts, chats, Reader requests and online AI. Network controls take effect in other open Orbit windows on the same origin. Private sessions suppress new stored activity in that tab. They still permit online requests unless you disable those separately. End a private session to discard unsaved activity and reopen the earlier workspace. If you resume saving after disabling it, reload when prompted to keep the intervening drafts private.

In Workspace settings under **Data and backup**, **Download full backup** creates an unencrypted JSON file from saved records. It can contain personal notes, chat history, saved readings, research and memory. Keep it somewhere private. It excludes model downloads, session drafts, recovery copies and privacy switches.

**Restore from file** checks the format, checksum and contents on this device. Review the additions and replacements, then select the records you want. **Each replacement overwrites the whole record**, which can include an entire collection of notes or boards. Back up current work first. When the file contains both additions and replacements, **Missing only** preserves everything already saved. Unchanged records are skipped. If a selected record changes after review, Orbit asks you to reopen the file. **Undo last restore** in the Privacy Center protects later edits.

**Recently cleared** keeps up to eight undo copies for up to seven days. A session draft's recovery copy remains in that tab's session storage. If storage cannot hold an undo copy, Cancel keeps the originals. Permanent deletion requires a separate confirmation. Reload other open windows when prompted after a restore or clear. Copy any unsaved work first.

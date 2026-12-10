# Orbit Browser

Orbit is a browser workspace with Home, Study, and Workshop spaces. Save websites as tabs, filter tabs in the sidebar, and drag them into place on the canvas. You can also edit journal entries, change the study plan, save library readings, and keep notes on the idea board. The address bar opens web searches and websites in your regular browser.

[Open OrbitBrowser](https://orbitcloudbrowser.vercel.app/orbitbrowser/)

The app stores workspace data and settings in this browser. The ambient background follows your device's reduced motion setting and can be turned off in Workspace settings. Focus radio generates audio on the device and starts when you press Play.

## Orbit AI Dashboard

Open [Orbit AI Dashboard](https://orbitcloudbrowser.vercel.app/#orbit-dashboard) or choose **Search or go anywhere** from Orbit Today. **TurboStocks** reads daily closes and trading history for a ticker from Yahoo Finance. It shows related company headlines when the feed provides them, with links for news and filings. **OrbitStudy** builds notes and active-recall cards from cited reference passages. **TurboBrowser** looks up public sources, including Wikipedia, Hacker News for recent technology stories, and Crossref for academic references.

Use **Browse Web → Off** to send dashboard questions to the on-device model. A cached model can load offline. The first setup requires an explicit download, and simple calculations work immediately. **Auto** sends the search topic to the relevant public source and opens the selected source in the dock.

Drag the divider or use its arrow keys to resize the workspace. The source browser has address history, swap, expand, and close controls. **Resume browser** reopens the session. Source history, split settings, and dashboard conversations are stored in this browser. On narrow screens the two panes stack and scroll independently. The pane renders source readers and sandboxed website embeds. Sites that block embedding still provide an **Open original** link.

## TurboAgents

Open **TurboAgents** from Orbit Today, find it with the command palette, or visit `/orbitbrowser/` in a production build. App Finder searches the 38-project TurboUniverse catalog and supports follow-up requests about its results. The directory also includes TurboUniverse AI Studio and an independent PrometAI link. It opens each app at its original destination. OrbitBrowser does not send conversations to these apps or access their accounts.

**Search** looks up reference articles without a model, sign-in, or API key. Select **Search with sources** from Orbit Today or open `/orbitbrowser/#turbo-search` and type a question. OrbitBrowser highlights a relevant passage when it finds one and shows its source. For follow-up questions that refer back to a topic, OrbitBrowser includes the earlier topic in the query to Wikipedia. **Search the wider web** uses your configured search engine. Looking up new articles requires internet access. You can reopen prior results from this browser's history while offline.

Open **Screen** in TurboAgents to choose a tab, window, or screen through your browser's picker. Select **Read visible text** to read one frame, or choose a screenshot on a device that cannot share its screen. English text recognition runs on the device. The app loads its recognition files on demand. You can review, edit, or copy the result. **Use in private chat** ends sharing and opens a separate chat that clears when you leave. Try **Show screen text**, **Count words**, or **Find a phrase** immediately. Other screen questions use your chosen on-device model. Screen images and private chat messages stay out of saved history and cloud requests.

Choose **Workspace Actions** and type something like **Open Study**, **Open Canvas**, **Share my screen**, **Search photosynthesis**, or **Save note: Review chapter 2**. Review what OrbitBrowser plans to do, then choose **Run action**. Search is prepared in the Search box for you to submit. Notes go to Workshop's idea board. Calculator, focus plans, and checklists also work through Workspace Actions and use no model.

Open **Computer** to choose a folder on your device in a browser that supports folder access, such as Chrome or Edge on desktop. You can also select a single text file. Preview supported text files, then select a passage to discuss in a private on-device chat. **Workspace Actions** accepts commands such as **List files**, **Read file notes.txt**, and **Create file ideas.md: My next project**. Review the folder, file name, and text before running the action. The browser may ask for write permission when creating a file. Creation is limited to new `.txt` and `.md` files in the selected folder. File previews and action drafts stay in memory. Choose **Disconnect** or leave TurboAgents to drop the folder connection. Computer actions work offline without a model or Groq key.

Use **Find in folder** in Computer to look for a phrase in supported text files, or ask Workspace Actions to **Find meeting notes in files**. Results include line numbers and open directly in the file preview. Searches inspect a limited number of files at the top level of the chosen folder. Queries and results stay on your device.

Choose **Ask Turbo AI** from Orbit Today or open `/orbitbrowser/#turbo-ai` to start an on-device chat. Simple questions such as **What is 12 × 7?** use the calculator immediately. **Lite** runs SmolLM2 135M on the CPU and downloads about 160 MB the first time. It works without WebGPU and is best for short, simple prompts. **Standard** runs Qwen2.5 0.5B through WebGPU and downloads about 300 MB. Both use recent messages for follow-up questions and need HTTPS or localhost. On a production build, wait for the app to confirm that the model is saved before disconnecting. Reopen the same site in the same browser profile and select **Load offline model**. Clearing site data or moving to a different site address requires downloading it again.

**Quick tools** and **App Finder** work from the cached site without downloading a model. Open **Tools** to calculate an expression, plan a focus session, or turn notes into a checklist. You can also enter `/calc`, `/focus`, or `/checklist` in the chat box. Drafts stay in this browser tab and are kept separately by conversation and reply mode.

Lite uses [SmolLM2](https://huggingface.co/HuggingFaceTB/SmolLM2-135M-Instruct) with Transformers.js. Standard uses [Qwen2.5](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct) with WebLLM. Runtime license notices ship with the site in `/licenses/`.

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

Open the address shown by Vite. Use Ctrl or Command + K to find a tab or open a web search, and Ctrl or Command + Shift + K to open the canvas.

## Build and host

```sh
npm run build
npm run preview
```

The build output is in `dist/`. The repository includes Vercel settings for the Vite build.

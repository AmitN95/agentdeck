# Using AgentDeck with Atomic Chat

There are two ways to work with [Atomic Chat](https://github.com/AtomicBot-ai/Atomic-Chat), and you can use both:

1. **Start sessions in AgentDeck** on a model you downloaded in Atomic Chat.
2. **Keep working inside the Atomic Chat app**, and let AgentDeck see those conversations and hold its agent tasks to
   your team's lessons.

## Before you start

- Install Atomic Chat and download at least one model in it.
- For the lessons inside the Atomic Chat app (below), you also need Node.js on your `PATH`.

## Start a session in AgentDeck

1. Press **⌘N** (Ctrl+N) and pick a git repository.
2. Choose the **Atomic Chat** agent. Leave **Model** empty for the newest model you have, or pick one from the list.
3. Give it a task.

Nothing else needs setting up. The session runs Atomic Chat's own coding agent in its own worktree, and gets the
project's approved lessons and the lesson and knowledge tools. Your Atomic Chat settings are not changed.

The agent asks you before it runs a command, or changes a file outside its worktree. **Allow all commands in this
session** stops the command questions until the session is restarted. A session nobody watches, such as one from the
task queue or a swarm, waits for your answer. Reading files and editing inside the worktree do not ask.

- When Atomic Chat's **Local API Server** is on, AgentDeck uses it. If it asks for a key, set `ATOMIC_CHAT_API_KEY` for
  AgentDeck.
- When it is off, AgentDeck starts Atomic's engine on the model itself (GGUF models only) and unloads it two minutes
  after the last Atomic session ends. It does not load a second copy while Atomic Chat has a model loaded.

## See your Atomic Chat conversations

**Overview** has an **Atomic Chat** panel with your conversations of the last week. Choose a project for a conversation
to put it on the board while it is live and into **Build from past work**. An agent task that worked in a project's
folder is assigned by itself.

Your team sees that you are working in Atomic Chat only if you tick **Show my team that I'm working in Atomic Chat**,
and never a conversation's title.

## Lessons in agent tasks inside the Atomic Chat app

Sessions you start in AgentDeck already follow the lesson rule. Tasks you run inside the Atomic Chat app need
AgentDeck's package, added once:

1. In AgentDeck, open **Settings → General** and turn on **Lessons in agents started outside AgentDeck**. This switch
   also adds the same rule to your own Claude Code, Codex and Gemini CLI settings; turning it off removes it.
2. Press **Show the folder** under the switch. It opens the `agentdeck-lessons` folder
   (`~/.agentdeck/atomic-package/agentdeck-lessons`).
3. In Atomic Chat, open **Settings → Agent packages** and press **Add package**.
4. Press **Choose folder**, pick `agentdeck-lessons`, then press **Import**. `.agentdeck` is a hidden folder: in the
   macOS file window press **⌘⇧G** and paste the path.

Now run an agent task on a git repository. It starts with the project's approved lessons. If it changed the repository,
it is sent back once until it saves a lesson or says there is nothing new. Atomic may ask you to allow
`save_lesson` or `no_lesson`. A saved lesson waits in **Tools → Lesson review** until you approve it.

**Where the rule does not apply**

- Plain chats. Only agent tasks load packages.
- Plan Mode and secure projects: Atomic does not load packages there.
- A task in which you turned the package off.
- A folder that is not a git repository.

**Turning it off:** turn off the switch in AgentDeck. The package stays in Atomic Chat and does nothing. You can also
remove it in **Agent packages**.

**If nothing happens,** check that the switch is on, that `node --version` works in a new terminal, and that the task
runs inside a git repository. If a new AgentDeck release says the package changed, add the folder again.

The package is tested with the agent inside Atomic Chat 3.0.0. Adding it through Atomic Chat's window has not been
tested yet; please [open an issue](https://github.com/AmitNakash95/agentdeck/issues) if a step does not match what you
see.

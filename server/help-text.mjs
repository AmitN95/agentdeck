// Said by the server's MCP tools and by the app's own, so an agent reads the same thing through either.

/** When an agent should think of asking. It decides by itself: nobody has to tell it that a teammate could help. */
export const HELP_JUDGE = 'Judge for yourself, without being asked: when a task has a part you may not be able to do, or do well (a system or account you have no access to, a design file, expertise you lack), check list_helpers. If a teammate offers that capability and it is worth their time, tell your person and call ask_for_help: no teammate sees anything until your person approves the text. Otherwise carry on and say nothing about it.'

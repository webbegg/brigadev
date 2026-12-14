# Vocabulary

The words brigadev uses in text you read: notifications, dialogs, the status bar, and widgets.
Internal names stay in code, logs, and prompts; the screen says what happens instead.
`tests/vocabulary.test.ts` reads the table below and fails when a never-say word appears in that text.
Slash command names such as `/brigadev:harness` are names you type, so they are exempt.

| Never say | Say instead |
| --- | --- |
| child process | agent run |
| bus | nothing: describe the effect |
| payload | details |
| stderr | output |
| stdout | output |

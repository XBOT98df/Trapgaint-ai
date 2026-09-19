// @ts-nocheck

import { TrapGaint } from "@trapgaint-ai/core"
import { ReadTool } from "@trapgaint-ai/core/tools"

const trapgaint = TrapGaint.make({})

trapgaint.tool.add(ReadTool)

trapgaint.tool.add({
  name: "bash",
  schema: {
    type: "object",
    properties: {
      command: {
        type: "string",
        description: "The command to run.",
      },
    },
    required: ["command"],
  },
  execute(input, ctx) {},
})

trapgaint.auth.add({
  provider: "openai",
  type: "api",
  value: process.env.OPENAI_API_KEY,
})

trapgaint.agent.add({
  name: "build",
  permissions: [],
  model: {
    id: "gpt-5-5",
    provider: "openai",
    variant: "xhigh",
  },
})

const sessionID = await trapgaint.session.create({
  agent: "build",
})

trapgaint.subscribe((event) => {
  console.log(event)
})

await trapgaint.session.prompt({
  sessionID,
  text: "hey what is up",
})

await trapgaint.session.prompt({
  sessionID,
  text: "what is up with this",
  files: [
    {
      mime: "image/png",
      uri: "data:image/png;base64,xxxx",
    },
  ],
})

await trapgaint.session.wait()

console.log(await trapgaint.session.messages(sessionID))

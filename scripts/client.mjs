import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Data, Effect } from "effect";

export class ToolFailed extends Data.TaggedError("ToolFailed") {}

/** An MCP connection as Effects. `call` fails when the tool reports an error; `raw` hands the answer over as it is. */
export const connect = Effect.fnUntraced(function* (site, token) {
  const client = new Client({ name: "shoebox-scripts", version: "1" });
  const requestInit = { headers: { Authorization: `Bearer ${token}` } };
  yield* Effect.promise(() => client.connect(new StreamableHTTPClientTransport(new URL(`${site}/mcp`), { requestInit })));
  const raw = (name, args = {}) => Effect.promise(() => client.callTool({ name, arguments: args }));
  const call = (name, args) =>
    Effect.flatMap(raw(name, args), (result) =>
      result.isError
        ? Effect.fail(new ToolFailed({ message: `${name}: ${result.content[0].text}` }))
        : Effect.succeed(JSON.parse(result.content[0].text)),
    );
  return { raw, call, tools: Effect.map(Effect.promise(() => client.listTools()), ({ tools }) => tools) };
});

export const request = (url, init) => Effect.promise((signal) => fetch(url, { signal, ...init }));
export const textOf = (response) => Effect.promise(() => response.text());
export const jsonOf = (response) => Effect.promise(() => response.json());
export const step = (label, detail = "") => Effect.sync(() => console.log("ok  ", label, detail));
export const main = (program) => Effect.runPromise(Effect.timeout(program, "2 minutes")).then(() => process.exit(0));

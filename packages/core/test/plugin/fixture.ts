import { AgentV2 } from "@trapgaint-ai/core/agent"
import { AISDK } from "@trapgaint-ai/core/aisdk"
import { Catalog } from "@trapgaint-ai/core/catalog"
import { CommandV2 } from "@trapgaint-ai/core/command"
import { Credential } from "@trapgaint-ai/core/credential"
import { AppNodeBuilder } from "@trapgaint-ai/core/effect/app-node-builder"
import { LayerNodePlatform } from "@trapgaint-ai/core/effect/app-node-platform"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { EventV2 } from "@trapgaint-ai/core/event"
import { FileSystem } from "@trapgaint-ai/core/filesystem"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { Integration } from "@trapgaint-ai/core/integration"
import { Location } from "@trapgaint-ai/core/location"
import { Npm } from "@trapgaint-ai/core/npm"
import { PluginV2 } from "@trapgaint-ai/core/plugin"
import { Reference } from "@trapgaint-ai/core/reference"
import { SkillV2 } from "@trapgaint-ai/core/skill"
import { Effect, Layer } from "effect"
import { tempLocationLayer } from "../fixture/location"

const npmLayer = Layer.succeed(
  Npm.Service,
  Npm.Service.of({
    add: () => Effect.succeed({ directory: "", entrypoint: undefined }),
    install: () => Effect.void,
    which: () => Effect.succeed(undefined),
  }),
)

export const PluginTestLayer = AppNodeBuilder.build(
  LayerNode.group([
    FileSystem.node,
    FSUtil.node,
    Location.node,
    Npm.node,
    Credential.node,
    EventV2.node,
    LayerNodePlatform.httpClient,
    PluginV2.node,
    AgentV2.node,
    AISDK.node,
    Catalog.node,
    CommandV2.node,
    Integration.node,
    Reference.node,
    SkillV2.node,
  ]),
  [
    [Location.node, tempLocationLayer],
    [Npm.node, npmLayer],
  ],
)

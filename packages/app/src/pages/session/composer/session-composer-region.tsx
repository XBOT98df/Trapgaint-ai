import { Show, createMemo, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import { Icon } from "@trapgaint-ai/ui/icon"
import { IconButton } from "@trapgaint-ai/ui/icon-button"
import { useLanguage } from "@/context/language"
import { useSettings } from "@/context/settings"
import { useSync } from "@/context/sync"
import { SessionPermissionDock } from "@/pages/session/composer/session-permission-dock"
import { SessionQuestionDock } from "@/pages/session/composer/session-question-dock"
import { SessionFollowupDock } from "@/pages/session/composer/session-followup-dock"
import { SessionRevertDock } from "@/pages/session/composer/session-revert-dock"
import { SessionTodoDock } from "@/pages/session/composer/session-todo-dock"
import type { SessionComposerRegionController } from "./session-composer-region-controller"

export function SessionComposerRegion(props: {
  controller: SessionComposerRegionController
  promptInput: JSX.Element
  sessionID?: string
  focusInput?: VoidFunction
  onStop?: (sessionID: string) => Promise<void>
}) {
  const language = useLanguage()
  const controller = props.controller
  const settings = useSettings()
  const sync = useSync()
  const [store, setStore] = createStore<{ stopping?: string; writing?: string }>({})
  const background = createMemo(() => {
    const request = controller.state.questionRequest()
    const tool = request?.tool
    if (!request || !tool || request.sessionID !== props.sessionID || controller.child()) return
    if (controller.state.permissionRequest()) return
    const pending = sync().data.part[tool.messageID]?.some(
      (part) =>
        part.type === "tool" &&
        part.tool === "question" &&
        part.sessionID === request.sessionID &&
        part.callID === tool.callID &&
        part.state.status === "completed" &&
        part.state.metadata?.pending === true &&
        part.state.metadata.requestID === request.id,
    )
    return pending ? request : undefined
  })
  // Keep the session blocked for automatic queue draining. The normal submit
  // handler sends a message explicitly typed here immediately, even in Queue mode.
  const writing = createMemo(() => {
    const request = background()
    return request?.id === store.writing ? request : undefined
  })
  const write = () => {
    const request = background()
    if (!request) return
    setStore("writing", request.id)
    if (writing()) props.focusInput?.()
  }
  const stop = () => (
    <Show when={props.onStop && controller.state.questionRequest()} keyed>
      {(request) => (
        <IconButton
          icon="stop"
          size="large"
          type="button"
          aria-label={language.t("prompt.action.stop")}
          title={language.t("prompt.action.stop")}
          disabled={store.stopping === request.sessionID}
          onClick={() => {
            if (!props.onStop || store.stopping === request.sessionID) return
            setStore("stopping", request.sessionID)
            void props.onStop(request.sessionID).finally(() => {
              setStore("stopping", (id) => (id === request.sessionID ? undefined : id))
            })
          }}
        />
      )}
    </Show>
  )
  const rolled = () => {
    const revert = controller.revert()
    return revert?.items.length ? revert : undefined
  }

  return (
    <div
      ref={controller.setDockRef}
      data-component="session-prompt-dock"
      classList={{
        "w-full shrink-0 flex flex-col justify-center items-center pointer-events-none": true,
        "pb-3": !settings.general.newLayoutDesigns(),
        "bg-transparent": settings.general.newLayoutDesigns(),
        "bg-background-stronger": !settings.general.newLayoutDesigns(),
      }}
    >
      <div
        classList={{
          "w-full pointer-events-auto": true,
          "px-4 md:px-5": settings.general.newLayoutDesigns(),
          "px-3": !settings.general.newLayoutDesigns(),
          // Same reading column as the transcript above it, so the composer
          // lines up with the text it answers instead of running wider.
          "md:max-w-3xl md:mx-auto": controller.centered(),
        }}
      >
        {/* An approval can arrive during an open question. Show one interactive dock at a time
            so neither its decision buttons nor Stop can be pushed off a phone screen. */}
        <Show when={!writing() && !controller.state.permissionRequest() && controller.state.questionRequest()} keyed>
          {(request) => (
            <div>
              <SessionQuestionDock
                request={request}
                onSubmit={controller.onResponseSubmit}
                stop={stop()}
                onFollowup={background() ? write : undefined}
              />
            </div>
          )}
        </Show>

        <Show when={controller.state.permissionRequest()} keyed>
          {(request) => (
            <div>
              <SessionPermissionDock
                request={request}
                stop={stop()}
                responding={controller.state.permissionResponding()}
                onDecide={(response) => {
                  controller.onResponseSubmit()
                  controller.state.decide(response)
                }}
              />
            </div>
          )}
        </Show>

        <Show when={writing()} keyed>
          {(request) => (
            <div class="mb-2 flex items-center gap-2" data-slot="question-followup">
              <button
                type="button"
                class="flex min-w-0 flex-1 items-center gap-2 rounded-lg bg-surface-base px-3 py-2 text-13-medium text-text-base"
                aria-label={language.t("session.question.restore")}
                title={language.t("session.question.restore")}
                onClick={() => setStore("writing", undefined)}
              >
                <Icon name="speech-bubble" size="small" />
                <span class="min-w-0 flex-1 truncate text-start">{request.questions[0]?.question}</span>
                <Icon name="chevron-down" class="rotate-180" size="small" />
              </button>
              {stop()}
            </div>
          )}
        </Show>

        <Show when={controller.showComposer() || writing()}>
          <Show when={!writing() && controller.dock()}>
            <div
              classList={{
                "overflow-hidden w-full flex justify-center": true,
                "pointer-events-none": controller.dockProgress() < 0.98,
              }}
              style={{
                "max-height": `${controller.dockHeight() * controller.dockProgress()}px`,
              }}
            >
              <div ref={controller.setDockBodyRef}>
                <SessionTodoDock
                  todos={controller.state.todos()}
                  collapsed={controller.todo.collapsed()}
                  onToggle={controller.todo.onToggle}
                  collapseLabel={language.t("session.todo.collapse")}
                  expandLabel={language.t("session.todo.expand")}
                  dockProgress={controller.dockProgress()}
                />
              </div>
            </div>
          </Show>
          <Show
            when={controller.promptReady()}
            fallback={
              <>

                <div
                  class="w-full min-h-32 md:min-h-40 rounded-md border border-border-weak-base bg-background-base/50 px-4 py-3 text-text-weak whitespace-pre-wrap pointer-events-none"
                  style={{ "margin-top": `${-36 * controller.dockProgress()}px` }}
                >
                  {controller.handoffPrompt() || language.t("prompt.loading")}
                </div>
              </>
            }
          >

            <div
              classList={{
                "relative z-[70]": true,
                "mt-4": !writing() && settings.general.newLayoutDesigns() && controller.dockProgress() > 0.001,
              }}
              style={{
                "margin-top": writing() || settings.general.newLayoutDesigns() ? undefined : `${-controller.lift()}px`,
              }}
            >
              <Show when={!writing() && controller.followup()?.items.length}>
                <SessionFollowupDock
                  items={controller.followup()!.items}
                  sending={controller.followup()!.sending}
                  onSend={controller.followup()!.onSend}
                  onEdit={controller.followup()!.onEdit}
                />
              </Show>
              <Show when={controller.child()} fallback={props.promptInput}>
                <div
                  ref={controller.setPromptRef}
                  class="w-full rounded-[12px] border border-border-weak-base bg-background-base p-3 text-16-regular text-text-weak"
                >
                  <span>{language.t("session.child.promptDisabled")} </span>
                  <Show when={controller.parentID()}>
                    <button
                      type="button"
                      class="text-text-base transition-colors hover:text-text-strong"
                      onClick={controller.openParent}
                    >
                      {language.t("session.child.backToParent")}
                    </button>
                  </Show>
                </div>
              </Show>
            </div>
          </Show>
        </Show>
      </div>
    </div>
  )
}

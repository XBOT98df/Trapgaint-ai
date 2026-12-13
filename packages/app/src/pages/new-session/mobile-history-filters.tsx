import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@trapgaint-ai/ui/v2/dialog-v2"
import { For, Show, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { WorkbenchIcon } from "@/components/workbench-icon"
import { useLanguage } from "@/context/language"

const statuses = ["all", "working", "attention", "error", "done"] as const
export type MobileHistoryStatus = (typeof statuses)[number]

export function MobileHistoryFilters(props: {
  workspace: string
  status: MobileHistoryStatus
  workspaces: string[]
  name: (key: string) => string
  apply: (workspace: string, status: MobileHistoryStatus) => void
  trigger: HTMLButtonElement
}) {
  const dialog = useDialog()
  const language = useLanguage()
  const [draft, setDraft] = createStore({ workspace: props.workspace, status: props.status })
  const workspace = () => (props.workspaces.includes(draft.workspace) ? draft.workspace : "")

  onCleanup(() =>
    requestAnimationFrame(() => {
      if (!dialog.active && props.trigger.isConnected) props.trigger.focus({ preventScroll: true })
    }),
  )

  return (
    <Dialog sheet position="bottom" containerClass="wb-mobile-filter-sheet">
      <DialogHeader hideClose>
        <DialogTitle>{language.t("workbench.sidebar.filters")}</DialogTitle>
        <button type="button" aria-label={language.t("common.close")} onClick={dialog.close}>
          <WorkbenchIcon name="close" />
        </button>
      </DialogHeader>
      <DialogBody>
        <fieldset>
          <legend>{language.t("workbench.sidebar.status")}</legend>
          <div class="wb-mobile-filter-statuses">
            <For each={statuses}>
              {(status) => (
                <label>
                  <input
                    class="sr-only"
                    type="radio"
                    name="mobile-history-status"
                    checked={draft.status === status}
                    onChange={() => setDraft("status", status)}
                  />
                  <span>{language.t(`workbench.sidebar.${status}`)}</span>
                </label>
              )}
            </For>
          </div>
        </fieldset>
        <fieldset>
          <legend>{language.t("workbench.sidebar.workspace")}</legend>
          <div class="wb-mobile-filter-workspaces">
            <For each={["", ...props.workspaces]}>
              {(key) => (
                <label>
                  <input
                    class="sr-only"
                    type="radio"
                    name="mobile-history-workspace"
                    checked={workspace() === key}
                    onChange={() => setDraft("workspace", key)}
                  />
                  <span>{key ? props.name(key) : language.t("workbench.sidebar.allWorkspaces")}</span>
                  <Show when={workspace() === key}>
                    <WorkbenchIcon name="check" />
                  </Show>
                </label>
              )}
            </For>
          </div>
        </fieldset>
      </DialogBody>
      <DialogFooter>
        <button
          type="button"
          disabled={!workspace() && draft.status === "all"}
          onClick={() => setDraft({ workspace: "", status: "all" })}
        >
          {language.t("workbench.sidebar.reset")}
        </button>
        <button
          class="wb-mobile-filter-apply"
          type="button"
          onClick={() => {
            props.apply(workspace(), draft.status)
            dialog.close()
          }}
        >
          {language.t("workbench.sidebar.applyFilters")}
        </button>
      </DialogFooter>
    </Dialog>
  )
}

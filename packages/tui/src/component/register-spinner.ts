import { getComponentCatalogue } from "@opentui/solid/components"
import { registerSpinner } from "opentui-spinner/solid"

export function registerTrapgaintSpinner() {
  if (!getComponentCatalogue().spinner) registerSpinner()
}

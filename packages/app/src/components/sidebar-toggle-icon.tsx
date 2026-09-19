import { createUniqueId } from "solid-js"

export function SidebarToggleIcon(props: { size?: number; class?: string }) {
  const id1 = createUniqueId()
  const id2 = createUniqueId()

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={props.size ?? 16}
      height={props.size ?? 16}
      viewBox="0 0 24 24"
      class={props.class}
    >
      <defs>
        <linearGradient id={id1} x1="3.086" x2="20.914" y1="3.086" y2="20.914" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
          <stop offset="1" stop-color="currentColor" stop-opacity=".3" />
        </linearGradient>
        <linearGradient id={id2} x1="3.086" x2="20.914" y1="3.086" y2="20.914" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
          <stop offset=".493" stop-color="currentColor" stop-opacity="0" />
          <stop offset=".997" stop-color="currentColor" stop-opacity=".3" />
        </linearGradient>
      </defs>
      <path
        fill={`url(#${id1})`}
        d="M22,12c0,1.105-0.895,2-2,2H4c-1.105,0-2-0.895-2-2c0-1.105,0.895-2,2-2h16 C21.105,10,22,10.895,22,12z M4,7h16c1.105,0,2-0.895,2-2c0-1.105-0.895-2-2-2H4C2.895,3,2,3.895,2,5C2,6.105,2.895,7,4,7z M20,17 H4c-1.105,0-2,0.895-2,2c0,1.105,0.895,2,2,2h16c1.105,0,2-0.895,2-2C22,17.895,21.105,17,20,17z"
      />
      <path
        fill={`url(#${id2})`}
        d="M20,16H4c-0.552,0-1,0.448-1,1c0,0.552,0.448,1,1,1h16c0.552,0,1-0.448,1-1C21,16.448,20.552,16,20,16z M4,8h16 c0.552,0,1-0.448,1-1c0-0.552-0.448-1-1-1H4C3.448,6,3,6.448,3,7C3,7.552,3.448,8,4,8z M20,11H4c-0.552,0-1,0.448-1,1 c0,0.552,0.448,1,1,1h16c0.552,0,1-0.448,1-1C21,11.448,20.552,11,20,11z"
      />
    </svg>
  )
}

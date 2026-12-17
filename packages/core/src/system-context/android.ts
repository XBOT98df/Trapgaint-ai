// The mobile server provisions these paths before importing the backend. An Android
// browser connected to a remote backend must describe that backend's tools instead.
export function androidEnvironment(env: NodeJS.ProcessEnv = process.env) {
  if (env.TRAPGAINT_CLIENT !== "mobile" || !env.TRAPGAINT_NODE) return []
  return [
    '  The app includes Node.js ' + process.version + ' in its private workspace. For Node setup or JavaScript tasks, use the bash tool to verify node --version and run the work here. If node is missing from PATH use "$TRAPGAINT_NODE" directly.',
    ...(env.TRAPGAINT_NPM_CLI && env.TRAPGAINT_NPX_CLI ? [
      '  npm and npx are bundled. Verify npm --version and install needed JavaScript packages locally in the project. Install scripts are disabled by default. For a blocked CLI script try node node_modules/.bin/<name>. Native desktop programs may be incompatible.',
      ...(env.TRAPGAINT_NODE_SETUP ? ['  If a command is missing, restore and check the app commands with "$TRAPGAINT_NODE" "$TRAPGAINT_NODE_SETUP" before reporting a blocker. You can also run "$TRAPGAINT_NODE" "$TRAPGAINT_NPM_CLI" directly. This setup only applies inside the app.'] : []),
    ] : []),
  ]
}

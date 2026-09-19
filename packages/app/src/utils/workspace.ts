/* Where a chat starts when there is no project to start it in: a fresh install, or the last
   project archived. The filesystem root, so the agent can range over the machine until the
   user picks a folder.

   The alternative, an empty directory, is not a directory. DirectoryDataProvider gates its
   whole subtree on a truthy one (`<Show when={directory()} keyed>` in
   pages/directory-layout.tsx), so a draft rooted at "" mounts no session UI at all and the
   layout's page grey is the only thing left on screen — which reads as the app booting to
   black. Every draft needs a real directory; when nothing else supplies one, this does. */
export const SYSTEM_WORKSPACE = "/"

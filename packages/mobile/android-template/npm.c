// Android executes packaged programs from nativeLibraryDir. npm's usual Unix
// wrappers use /usr/bin/env and cannot be executed from app storage.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

int main(int argc, char **argv) {
    const char *command = strrchr(argv[0], '/');
    command = command ? command + 1 : argv[0];
    const char *cli = NULL;
    if (!strcmp(command, "npm")) cli = getenv("TRAPGAINT_NPM_CLI");
    if (!strcmp(command, "npx")) cli = getenv("TRAPGAINT_NPX_CLI");
    if (!strcmp(command, "libnpm.so")) cli = getenv("TRAPGAINT_NPM_SHELL");
    const char *node = getenv("TRAPGAINT_NODE");
    if (!node || !cli || node[0] != '/' || cli[0] != '/') {
        fputs("Missing embedded Node runtime paths. Reopen the app to restore them.\n", stderr);
        return 127;
    }
    // Preserve argument boundaries even for spaces, options and shell metacharacters.
    char **args = calloc((size_t)argc + 2, sizeof(char *));
    if (!args) return 1;
    args[0] = (char *)node;
    args[1] = (char *)cli;
    memcpy(args + 2, argv + 1, (size_t)(argc - 1) * sizeof(char *));
    execv(node, args);
    perror("Starting embedded Node");
    return 126;
}

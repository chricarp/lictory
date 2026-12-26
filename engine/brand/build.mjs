// Makes the client of the live workspace and the server beside it from a built T3 Code:
// `node engine/brand/build.mjs <its folder>`. Vite and TanStack can write generated files,
// so they run in a throwaway copy with read-only inputs linked.
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { verify } from "./verify.mjs";

const root = resolve(process.argv[2]);
const lictory = resolve(import.meta.dirname, "../..");
const read = (file) => readFileSync(file, "utf8");
const out = join(import.meta.dirname, "dist");
const scratch = mkdtempSync(join(tmpdir(), "lictory-brand-"));
const web = join(scratch, "apps/web");
const patch = (file, find, replace, expected = 1) => {
  const path = join(web, file);
  const old = read(path);
  const matches =
    typeof find === "string"
      ? old.split(find).length - 1
      : [
          ...old.matchAll(
            new RegExp(
              find.source,
              find.global ? find.flags : find.flags + "g",
            ),
          ),
        ].length;
  if (matches !== expected)
    throw new Error(
      `${file}: expected ${expected} matches for ${find}, found ${matches}. Update the Lictory overlay.`,
    );
  const updated = old.replace(find, replace);
  if (updated === old)
    throw new Error(
      "Update the Lictory overlay for " + file + " (" + find + ")",
    );
  writeFileSync(path, updated);
};
try {
  mkdirSync(web, { recursive: true });
  for (const name of [
    "native",
    "apps/mobile",
    "scripts",
    "packages",
    "node_modules",
    "apps/server",
    "apps/desktop",
    "apps/web/node_modules",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "tsconfig.effect.json",
    "tsconfig.base.json",
    "third-party-licenses",
    "third-party-licenses.config.json",
    "package.json",
  ])
    symlinkSync(join(root, name), join(scratch, name));
  cpSync(join(root, "apps/web"), web, {
    recursive: true,
    filter: (path) =>
      !["dist", "node_modules", "public"].includes(path.split("/").at(-1)),
  });
  const assets = join(web, "public");
  mkdirSync(assets);
  for (const [name, file] of [
    ["lictory.svg", "apps/platform/static/icon.svg"],
    ["lictory-logo.svg", "packages/ui/public/brand/lictory-logo.svg"],
    ...["geist", "geist-mono"].map((font) => [
      `${font}.woff2`,
      `node_modules/@fontsource-variable/${font}/files/${font}-latin-wght-normal.woff2`,
    ]),
  ])
    cpSync(join(lictory, file), join(assets, name), { dereference: true });
  for (const file of ["Workspace.tsx", "workspaceBase.ts", "workspace.css"])
    cpSync(join(import.meta.dirname, file), join(web, "src", file));
  const logo = read(join(assets, "lictory-logo.svg"));
  const artwork = logo.match(/<g id="lictory-logo"[^]+<\/g>/)?.[0];
  if (!artwork || !logo.includes('viewBox="0 0 818 203"'))
    throw new Error("Check the Lictory wordmark and its proportions.");
  const license = read(join(root, "LICENSE"));
  const notices = [
    read(join(import.meta.dirname, "notices.md")),
    "## T3 Code\n\nThe workspace is built on T3 Code (https://github.com/pingdotgg/t3code).\n\n" +
      license,
    "## Lictory\n\n" + read(join(lictory, "LICENSE")),
    ...["geist", "geist-mono"].map((font) =>
      read(join(lictory, `LICENSES/${font}.txt`)),
    ),
  ];
  writeFileSync(join(assets, "notices.txt"), notices.join("\n\n"));
  writeFileSync(
    join(assets, "manifest.webmanifest"),
    JSON.stringify({
      name: "Lictory",
      short_name: "Lictory",
      display: "standalone",
      start_url: "/",
      theme_color: "#111214",
      icons: [{ src: "lictory.svg", sizes: "any", type: "image/svg+xml" }],
    }),
  );
  patch(
    "index.html",
    /\/favicon.ico|\/apple-touch-icon.png/g,
    "/lictory.svg",
    3,
  );
  const { version } = JSON.parse(read(join(web, "package.json")));
  writeFileSync(join(assets, "workspace.json"), JSON.stringify({ version }));
  const boot = read(join(import.meta.dirname, "boot.js")).replace(
    /^\/\/.*\n/gm,
    "",
  );
  patch(
    "index.html",
    "<head>",
    () => `<head>\n    <script>\n${boot}    </script>`,
  );
  patch("index.html", 'sizes="48x48"', 'sizes="any"');
  patch("index.html", /T3 Code/g, "Lictory", 4);
  patch(
    "index.html",
    /(<img id="boot-shell-logo"[^>]+>)/,
    '$1<script>if(self!==top)document.getElementById("boot-shell-logo").remove()</script>',
  );
  patch(
    "src/branding.logic.ts",
    /return \(\s*\/\/ oxlint[^]+?\? "Dev" : "Beta"\)\s*\);/,
    'return "Latest";',
  );
  patch(
    "src/components/T3AppIcon.tsx",
    /import appIconUrl from .*;/,
    'const appIconUrl = import.meta.env.BASE_URL + "lictory.svg";',
  );
  patch(
    "src/components/T3Wordmark.tsx",
    /<svg [^]+?<\/svg>/,
    '<svg {...props} viewBox="0 0 818 203">' +
      artwork
        .replace("fill-rule", "fillRule")
        .replace("clip-rule", "clipRule") +
      "</svg>",
  );
  patch(
    "src/components/ui/standalone-page.tsx",
    /\s*\{\/\* oxlint[^\n]*\n\s*<span [^>]+>Code<\/span>/,
    "",
  );
  const layout = "src/components/AppSidebarLayout.tsx";
  patch(
    layout,
    'import ThreadSidebar from "./Sidebar";',
    'import { TaskSidebar } from "../Workspace";',
  );
  patch(
    layout,
    "<ThreadSidebar routeReveal={sidebarRouteReveal} />",
    "<TaskSidebar />",
  );
  patch(layout, /gt`Threads`/g, '"Task agents"', 2);
  patch(
    "src/components/sidebar/SidebarChrome.tsx",
    /function SidebarBrandMark\(\{ onBackdrop \}: \{ onBackdrop: boolean \}\) \{[^]+?\n}/,
    'function SidebarBrandMark(_props: { onBackdrop: boolean }) { return <T3Wordmark className="h-5 w-auto"/>; }',
  );
  patch(
    "src/main.tsx",
    'import "./index.css";',
    '$&\nimport "./workspace.css";',
  );
  const app = "src/AppRoot.tsx";
  patch(
    app,
    "import { RouterProvider }",
    'import { Workspace } from "./Workspace";\n$&',
  );
  patch(app, "<AppAtomRegistryProvider>", "$&<Workspace>");
  patch(app, "</AppAtomRegistryProvider>", "</Workspace>$&");
  const chat = "src/components/ChatView.tsx";
  patch(
    chat,
    'import { ChatHeader } from "./chat/ChatHeader";',
    'import { TaskHeader, inTask, useTaskPanel } from "../Workspace";',
  );
  patch(
    chat,
    /<ChatHeader\s+activeThreadEnvironmentId=[^]+?\n            \/>/,
    `<TaskHeader threadId={activeThread.id} title={activeThread.title}
      showSubagents={subagentsSurfaceAvailable && projectedSubagents.some(agent => !agent.childThreadId)
        ? addSubagentsSurfaceStable : null} />`,
  );
  patch(
    chat,
    "COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,\n            )",
    "!inTask && $&",
  );
  patch(
    "src/rightPanelLayout.ts",
    '"(max-width: 980px)"',
    'window.self === window.top ? "(max-width: 980px)" : "(max-width: 759px)"',
  );
  patch(
    "src/components/DiffPanel.tsx",
    "!toolCallSelection && settings.diffFilesCollapsed",
    "$& && (window.self === window.top || diffFileKeys.length > 1)",
  );
  // An embedded diff would otherwise reopen over the conversation in a narrow tab.
  patch(
    "src/rightPanelStore.ts",
    "name: RIGHT_PANEL_STORAGE_KEY,",
    'name: window.self === window.top ? RIGHT_PANEL_STORAGE_KEY : RIGHT_PANEL_STORAGE_KEY + ":embedded",',
  );
  patch(
    chat,
    "const activeThreadRef = useActiveThreadRef(activeThread);",
    "$&\n  useTaskPanel(embedded ? null : activeThreadRef);",
  );
  patch(
    chat,
    /\{showComposerContextStrip && \(\s*<div [^]+?<\/div>\s*\)\}/,
    "{null}",
  );
  const said = "src/components/chat/TimelineUserMessageRow.tsx";
  patch(
    said,
    "const userMessage = resolveUserMessagePresentation(row.message);",
    "const userMessage = ownWords(resolveUserMessagePresentation(row.message));",
  );
  patch(said, /^/, 'import { ownWords } from "../../Workspace";\n');
  const composer = "src/components/chat/ChatComposer.tsx";
  patch(
    composer,
    /const composerControls = \(\s*<RuntimeModeLimitsTargetContext[^]+?<\/RuntimeModeLimitsTargetContext>\s*\);/,
    "const composerControls = null;",
  );
  patch(
    composer,
    /const openModelPicker = \(\) => \{[^]+?\n  \};/,
    "const openModelPicker = () => {};",
  );
  const suggestions = "src/components/chat/useComposerMenuItems.ts";
  patch(
    suggestions,
    /\.\.\.matchComposerThreadItems\([^]+?(?=\.\.\.workspaceEntries.entries.map)/,
    "",
  );
  patch(
    suggestions,
    "...builtInSlashCommandItems, ...visibleProviderSlashCommandItems",
    "...visibleProviderSlashCommandItems",
  );
  patch(composer, "Ask anything...", "Message the agent…");
  patch(
    composer,
    /Enable a provider in Settings( to send a message)?/g,
    "This agent is unavailable",
    2,
  );
  patch(
    "src/composerPlaceholder.ts",
    "Ask anything. @ files, $ skills, / commands",
    "Message the agent… Use @ to mention files.",
  );
  patch(
    "src/shortcuts/commandPaletteCommands.ts",
    /      "theme.select": [^]+?(?=      "commandPalette.toggle":)/,
    "",
  );
  patch(
    "src/shortcuts/chatRouteCommands.ts",
    /      "chat.newLocal": startNewLocal,[^]+?(?=      "preview.toggle":)/,
    "",
  );
  patch(
    "src/components/threadActionMenu.logic.ts",
    /withShortcutDetails\((groupedItems|menuItems),/g,
    "withShortcutDetails($1.filter(({ id }) => /^(rename|regenerate-title|mark-unread|copy)/.test(id)),",
    2,
  );
  patch(
    "src/components/chat/useThreadLifecycle.tsx",
    /<SettledThreadStatusLine\s+settledAt=[^]+?\n    \/>/,
    "null",
  );
  const details = "src/components/chat/ThreadDetailsPanel.tsx";
  patch(
    details,
    /\b(environment|workspace): density === "full" && visible\.\1,/g,
    "$1: false,",
    2,
  );
  patch(
    details,
    "scripts: visible.scripts && props.activeProjectScripts !== undefined,",
    "scripts: false,",
  );
  patch(
    details,
    "branch: offersGit && folderIsRepo && visible.branch,",
    "branch: false,",
  );
  patch(
    details,
    /automations:\s*density === "full" && !props.draftId && visible.automations \? \([^]+?\) : null,/,
    "automations: null,",
  );
  patch(
    details,
    /showActions=\{visible\.gitActions\}/g,
    "showActions={false}",
    2,
  );
  const palette = "src/components/CommandPalette.tsx";
  patch(
    palette,
    "const rootGroups = buildRootGroups({ actionItems, recentThreadItems }, messages);",
    `const workspaceActions = actionItems.filter(({value}) => ["find-current-thread", "action:open-file-picker", "action:search-project-contents"].includes(value));
    const rootGroups = buildRootGroups({ actionItems: workspaceActions, recentThreadItems: [] }, messages);`,
  );
  patch(
    palette,
    "buildNestedSearchItems(actionItems, deferredQuery)",
    "buildNestedSearchItems(workspaceActions, deferredQuery)",
  );
  patch(
    palette,
    "projectSearchItems: projectSearchItems,",
    "projectSearchItems: [],",
  );
  patch(palette, "Find in current thread", "Find in this conversation");
  patch(palette, /Search project contents/g, "Search files", 2);
  patch(
    palette,
    /const settingsSearchItems = useCommandPaletteSettingsItems\(.*\);/,
    "const settingsSearchItems = [] as const;",
  );
  patch(
    "src/components/ChatView.tsx",
    /const showOpenInPicker = shouldShowOpenInPicker\(\{[^]+?\}\);/,
    "const showOpenInPicker = false;",
  );
  const shell = "src/routes/__root.tsx";
  patch(
    shell,
    "showSidebar={!isWelcome}",
    "showSidebar={!isWelcome && window.self === window.top}",
  );
  patch(shell, "void configureClientTracing();", "void 0;");
  patch(shell, "<DesktopWebLinkCoordinator />", "null");
  patch(
    shell,
    "beforeLoad: async ({ location }) => {",
    `$&
    if (/^\\/(settings|welcome|connect|pair|guest|approve-agent|connect-agent|new|draft|pull-requests|issues|usage|workflows)(\\/|$)/.test(location.pathname)) throw redirect({ to: "/", replace: true });`,
  );
  patch(
    shell,
    /<(?:ConnectOnboardingDialog|RelayClientInstallDialog|ChatGptWelcomeCoordinator|AddProjectToMachineDialogHost|ConnectDeviceApprovalCoordinator|UseInAnotherAppDialogHost|GuestShareDialogHost) \/>/g,
    "{null}",
    7,
  );
  patch(
    shell,
    /<FirstRunGate\s+enabled=\{primaryEnvironmentAuthenticated\}/,
    "<FirstRunGate enabled={false}",
  );
  patch(
    "src/routes/_chat.index.tsx",
    "import { workspaceAreaProps }",
    'import { leadThread } from "../Workspace";\n$&',
  );
  patch(
    "src/routes/_chat.index.tsx",
    /function IndexDraftLanding\(\) \{[^]+?\n}/,
    `function IndexDraftLanding(){
 const threads=useVisibleThreadShells();
 const router=useRouter();
 const thread=leadThread(threads);
 useEffect(()=>{ if(thread) void router.navigate({ to:"/$environmentId/$threadId",params:{environmentId:thread.environmentId,threadId:thread.id},replace:true }); },[thread,router]);
 return <p role="status" className="p-6 text-sm">Opening workspace…</p>;
}`,
  );
  patch(
    "src/router.ts",
    "import { routeTree }",
    'import { workspaceBase } from "./workspaceBase";\n$&',
  );
  patch(
    "src/router.ts",
    "context: {},",
    '$&\n    basepath: workspaceBase || "/",',
  );
  const target = "src/environments/primary/target.ts";
  patch(
    target,
    'import { msg } from "gt-react";',
    '$&\nimport { workspaceBase } from "../../workspaceBase";',
  );
  patch(
    target,
    'rawValue: window.location.origin,\n    source: "window-origin",',
    'rawValue: window.location.origin + workspaceBase + "/",\n    source: "window-origin",',
  );
  patch(
    target,
    "wsBaseUrl: url.toString(),",
    'wsBaseUrl: url.toString() + "ws",',
  );
  patch(
    target,
    "url.pathname = pathname;",
    () => 'url.pathname = url.pathname.replace(/\\/$/, "") + pathname;',
  );
  // Its one connection lives as long as the page: nothing of a workspace stays on the disk.
  patch(
    "src/connection/storage.ts",
    "const bridge = window.desktopBridge;",
    `let held: string | null = null;
  const bridge = {
    getConnectionCatalog: async () => held,
    setConnectionCatalog: async (raw: string, _claim?: string) => {
      held = raw;
      return true;
    },
  };`,
  );
  // Lictory passes on neither browsers in the sandbox nor speech.
  patch("src/appInit.tsx", "  startBrowserProfileReporting();\n", "");
  patch(
    "src/components/chat/ComposerSpeechButton.tsx",
    "function ComposerSpeechButton(props: SpeechControlsProps) {",
    "$&\n  return null;",
  );
  // The machine sets up the coding tools. Nobody can do that from a workspace.
  patch(
    "src/components/chat/ProviderStatusBanner.tsx",
    "export function getProviderStatusBannerKey(status: ServerProvider | null): string | null {",
    "$&\n  return null;",
  );
  // Files come from the sandbox and never run. The browser's PDF viewer needs a page that may.
  patch(
    "src/components/files/BrowserDocumentFrame.tsx",
    "const native =\n    props.isLocalFile &&",
    "const native =\n    false &&",
  );
  patch(
    chat,
    "terminalAvailable: activeProject !== null,",
    "$&\n    showTerminalControl: canOperateTerminal,",
  );
  patch(
    chat,
    "{...(activeProject && !runsOutsideHostCheckout",
    "{...(activeProject && canOperateTerminal && !runsOutsideHostCheckout",
  );
  patch(
    chat,
    /\{embedded \? null : \(\s*<ChatTerminalDrawers/,
    "{embedded || !canOperateTerminal ? null : (\n          <ChatTerminalDrawers",
  );
  patch(
    "src/components/RightPanelTabs.tsx",
    /(\{\s*label: msg\("Terminal"\),[^{}]+onClick: props\.onAddTerminal,\s*\}),/g,
    "...(props.terminalAvailable ? [$1] : []),",
    2,
  );
  // Lictory passes on nothing else a panel could show. Pull requests, items and new chats are its own.
  const panels = "src/components/RightPanelTabs.tsx";
  for (const name of ["actions", "addSurfaceActions"])
    patch(
      panels,
      new RegExp(
        `const ${name} = (\\[\\n    \\{\\n      label: msg\\("Browser"\\),[^]+?\\n  \\]) as const;`,
      ),
      `const ${name} = $1.filter(({ shortcut }) => "TFDA".includes(shortcut));`,
    );
  patch(panels, /Open a surface/g, "Open a panel", 2);
  patch(panels, /Add panel surface/g, "Add a panel", 3);
  patch(
    chat,
    "sideChatAvailable={sideChat.available}",
    "sideChatAvailable={false}",
    2,
  );
  for (const file of ["copy.mjs", "below.mjs"])
    cpSync(join(import.meta.dirname, file), join(web, file));
  patch(
    "vite.config.ts",
    "plugins: [\n      bootstrapTitlePlugin(),",
    "plugins: [\n      lictoryBelow, lictoryCopy, bootstrapTitlePlugin(),",
  );
  patch(
    "vite.config.ts",
    "plugins: () => [wholeCjkFontsOnlyPlugin()]",
    "plugins: () => [lictoryCopy, wholeCjkFontsOnlyPlugin()]",
  );
  patch(
    "vite.config.ts",
    "import react from",
    'import lictoryBelow from "./below.mjs";\nimport lictoryCopy from "./copy.mjs";\nimport react from',
  );
  patch(
    "vite.config.ts",
    "assetsInclude:",
    'base: "/_workspace/app/",\n    $&',
  );
  patch(
    "vite.config.ts",
    '["index.html", "epub-preview.html"]',
    '["index.html"]',
  );
  patch("vite.config.ts", 'baseName: "T3 Code"', 'baseName: "Lictory"');
  execFileSync(join(root, "node_modules/.bin/vp"), ["build"], {
    cwd: web,
    stdio: "inherit",
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH,
      T3CODE_WEB_SOURCEMAP: "false",
      APP_VERSION: version,
    },
  });
  // A relay or sign-in of somebody's hosted service would let a job be reached from outside Lictory.
  const server = join(root, "apps/server/dist");
  for (const name of readdirSync(server).filter((n) => n.endsWith(".mjs")))
    if (
      /relay\.t3\.codes|hzxSgY2cH10sDU2r|pk_live_Y2xlcm/.test(
        read(join(server, name)),
      )
    )
      throw new Error(
        `${name} was built with a hosted relay. Take it out of .env and build again.`,
      );
  const client = join(web, "dist");
  verify(client, license.trim());
  rmSync(out, { force: true, recursive: true });
  cpSync(join(root, "apps/server/dist"), out, {
    recursive: true,
    filter: (p) => !p.endsWith(".map") && !p.endsWith("/client"),
  });
  cpSync(client, join(out, "client"), { recursive: true });
  symlinkSync(
    join(root, "apps/server/node_modules"),
    join(out, "node_modules"),
  );

  console.log("LICTORY_MACHINE_ENGINE=" + join(out, "bin.mjs"));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

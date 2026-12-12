"""Auth layers: `sonar auth` commands, the modules that implement them, and how they reach
state, the keychain and project discovery. Fork-only review aid."""

import os
import re

from projections import request, result

LAYERS = [
    ("src/index.ts", "entry"),
    ("src/core/commands/", "runtime"),
    ("src/commands/auth/", "command"),
    ("src/commands/system/reset-auth.ts", "command"),
    ("src/core/auth/", "auth"),
    ("src/core/state/", "state"),
    ("src/core/host/keychain.ts", "keychain"),
    ("src/core/project-discovery/project-info.ts", "discovery"),
    ("src/core/project-discovery/local-project-config.ts", "discovery"),
    ("src/core/launch-darkly/flags-resolver.ts", "runtime"),
    ("src/commands/integrate/_common/hooks.ts", "integrate"),
    ("src/commands/integrate/_common/agent-integrate-postlude.ts", "integrate"),
    ("src/commands/integrate/_common/features/mcp-server-feature.ts", "integrate"),
    ("src/commands/integrate/_common/features/sonar-secrets-hooks-feature.ts", "integrate"),
    ("src/core/host/mcp/mcp-helper.ts", "integrate"),
]
RUNTIME_FILES = {"cli-runtime.ts", "invocation-context.ts", "sonar-command.ts"}
IMPORT = re.compile(
    r"""import\s+(?:type\s+)?[^'";]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)""", re.S
)
EXPORT = re.compile(r"^export\s+(?:async\s+)?(?:function|class|const|interface|type)\s+(\w+)", re.M)


def layer_of(path):
    for prefix, layer in LAYERS:
        if path == prefix or (prefix.endswith("/") and path.startswith(prefix)):
            if prefix == "src/core/commands/":
                return layer if os.path.basename(path) in RUNTIME_FILES else None
            return layer
    return None


def resolve(spec, importer):
    if spec.startswith("@/"):
        target = "src/" + spec[2:]
    elif spec.startswith("."):
        target = os.path.normpath(os.path.join(os.path.dirname(importer), spec))
    else:
        return None
    return target if target.endswith(".ts") else target + ".ts"


def read(path):
    with open(os.path.join(request.root, path), encoding="utf-8") as f:
        return f.read()


all_files = set(request.files())
files = sorted(p for p in all_files if p.endswith(".ts") and layer_of(p))
present = set(files)
entities, relationships = {}, []
for path in files:
    text = read(path)
    entities[f"module:{path}"] = {
        "kind": layer_of(path),
        "label": path.removeprefix("src/"),
        "data": {"exports": sorted(set(EXPORT.findall(text)))},
        "evidence": [{"kind": "file", "source": path}],
    }
    targets = {resolve(a or b, path) for a, b in IMPORT.findall(text)}
    for target in sorted(t for t in targets if t):
        if target in present and target != path:
            relationships.append(
                {"id": f"imports:{path}->{target}", "kind": "imports",
                 "from": f"module:{path}", "to": f"module:{target}"})

# `sonar auth <name>` subcommands, linked to the module whose handler they call.
tree = "src/commands/command-tree.ts"
if tree in all_files:
    text = read(tree)
    handler_module = {}
    for names, spec in re.findall(r"import\s+\{([^}]*)\}\s+from\s+'([^']+)'", text):
        target = resolve(spec, tree)
        for name in re.split(r"[,\s]+", names.replace("type ", "")):
            if name and target in present:
                handler_module[name] = target
    for block in re.split(r"\n\s*auth\s*\n\s*\.command\(", text)[1:]:
        name = re.match(r"'([\w-]+)'", block)
        if not name:
            continue
        cmd = f"command:auth {name.group(1)}"
        body = block.split("\n\n", 1)[0]
        entities[cmd] = {"kind": "cli", "label": f"sonar auth {name.group(1)}"}
        handlers = {handler_module[h] for h in re.findall(r"\b(\w+)\(", body) if h in handler_module}
        for target in sorted(handlers):
            relationships.append({"id": f"runs:{cmd}->{target}", "kind": "runs",
                                  "from": cmd, "to": f"module:{target}"})

result(entities=entities, relationships=relationships)

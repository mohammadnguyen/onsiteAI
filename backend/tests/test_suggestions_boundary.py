"""The boundary between a model and the records (DEC-AI-BOUNDARY-001), read
from the source: what each module imports.

* The module that talks to the model can import nothing that could write.
* Nothing that a model's answer passes through can reach the services that
  create Tasks and flags; the calls go the other way.
* No other module of the app talks to a model.

The database holds the same boundary by itself: ``test_ai_suggestion_model``.
"""

from __future__ import annotations

import ast
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
APP = BACKEND / "app"

# The model library, and what it might be replaced or reached with.
MODEL_LIBRARIES = {"anthropic", "openai", "google", "litellm", "httpx", "httpx2", "requests"}


def _module(path: Path) -> str:
    parts = path.relative_to(BACKEND).with_suffix("").parts
    return ".".join(parts[:-1] if parts[-1] == "__init__" else parts)


ALL = {_module(p): p for p in APP.rglob("*.py")}


def imports_of(module: str) -> set[str]:
    """Every name a module imports, wherever in the file, written out in full.
    ``from a import b`` counts as ``a`` and, if that is a module, ``a.b``."""
    path = ALL[module]
    package = module if path.name == "__init__.py" else module.rpartition(".")[0]
    found: set[str] = set()
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if isinstance(node, ast.Import):
            found.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            base = node.module or ""
            if node.level:
                parents = package.split(".")
                parents = parents[: len(parents) - (node.level - 1)]
                base = ".".join([*parents, base] if base else parents)
            found.add(base)
            found.update(
                f"{base}.{alias.name}" for alias in node.names if f"{base}.{alias.name}" in ALL
            )
    return found


def reachable_from(module: str) -> set[str]:
    """The app's modules that get loaded, directly or not, by this one."""
    seen: set[str] = set()
    todo = [module]
    while todo:
        name = todo.pop()
        if name in seen:
            continue
        seen.add(name)
        for imported in imports_of(name):
            parts = imported.split(".")
            # Importing a.b.c also runs a and a.b.
            todo += [".".join(parts[:n]) for n in range(1, len(parts) + 1)
                     if ".".join(parts[:n]) in ALL]
    return seen


SUGGESTIONS = {m for m in ALL if m.startswith("app.services.suggestions")}


def test_the_module_that_talks_to_the_model_can_do_nothing_else():
    allowed = {"app.services.suggestions", "app.services.suggestions.prompt", "anthropic"}
    outside = {
        name
        for name in imports_of("app.services.suggestions.reader")
        if name.split(".")[0] not in sys.stdlib_module_names
    }
    assert outside == allowed


def test_the_prompt_is_plain_text():
    assert all(
        name.split(".")[0] in sys.stdlib_module_names
        for name in imports_of("app.services.suggestions.prompt")
    )


def test_only_the_reader_talks_to_a_model():
    talks = {m for m in ALL if any(i.split(".")[0] in MODEL_LIBRARIES for i in imports_of(m))}
    assert talks == {"app.services.suggestions.reader"}


def test_suggestions_cannot_reach_the_services_that_create_records():
    creators = {
        m for m in ALL
        if m.startswith(("app.services.tasks", "app.services.potential_variations"))
    }
    assert "app.services.tasks.create" in creators
    assert "app.services.potential_variations.create" in creators
    for module in sorted(SUGGESTIONS):
        assert not reachable_from(module) & creators, module


def test_the_suggestions_package_never_builds_a_record():
    for module in sorted(SUGGESTIONS):
        for node in ast.walk(ast.parse(ALL[module].read_text(encoding="utf-8"))):
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
                assert node.func.id not in {"Task", "PotentialVariation", "insert", "update"}, (
                    module, node.lineno,
                )


def test_the_check_sees_what_it_should():
    """The reading of imports itself, on imports known to be there."""
    assert "app.services.suggestions" in imports_of("app.services.tasks.create")
    assert "app.services.suggestions.accept" not in ALL
    assert "app.services.tasks.create" in reachable_from("app.api.tasks")
    assert "app.services.suggestions.reader" in reachable_from("app.api.tasks")

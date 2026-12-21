#!/usr/bin/env python3
"""Model providers for the baseline runner: one thin adapter each.

The runner (baseline_runner.py) knows nothing about any vendor. An adapter
turns ``call_model(system, user, answer_schema)`` into one request and answers
in the neutral terms below. Adding a provider means a class here and a line in
PROVIDERS; the runner does not change (runner-spec.md, provider neutrality).

Keys and sign-ins are the provider SDK's business: nothing here reads,
prints or stores one. A provider's error text is not passed on either, only
its status, because such text can carry details of the request.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Protocol


class CallFailed(Exception):
    """No answer came back. The same call may work if tried again."""


class ProviderRejected(Exception):
    """Every call would fail the same way until the setup is fixed."""


@dataclass(frozen=True)
class Reply:
    """One model answer."""

    text: str
    # What the provider says answered, and what it counted.
    model_version: str | None = None
    input_tokens: int | None = None
    output_tokens: int | None = None
    # Why the text cannot be taken as an answer (refused, cut off), if so.
    problem: str | None = None


class Provider(Protocol):
    # Recorded in run-meta.json as really sent. The spec asks for 0; None
    # means the provider takes no temperature.
    temperature: float | None
    settings: dict[str, object]
    # US$ per million (input, output) tokens and where that comes from.
    price: tuple[float, float] | None
    price_basis: str | None

    def call_model(
        self, system: str, user: str, answer_schema: dict | None = None
    ) -> Reply:
        """Given a JSON Schema, the provider must hold the answer to it. An
        adapter that cannot do that raises ProviderRejected: it never drops
        the schema and asks anyway."""
        ...


class OfflineProvider:
    """Answers "nothing found" without leaving this machine.

    It exercises the files and the results folder, not a model, so the
    runner accepts it for smoke runs only.
    """

    temperature = 0.0
    settings: dict[str, object] = {}
    price = (0.0, 0.0)
    price_basis = "offline, no model is called"

    def __init__(self, model: str):
        del model

    def call_model(
        self, system: str, user: str, answer_schema: dict | None = None
    ) -> Reply:
        del system, user, answer_schema  # the one answer fits any facts schema
        return Reply(
            text='{"facts":[]}',
            model_version="offline",
            input_tokens=0,
            output_tokens=0,
        )


class AnthropicProvider:
    """Claude, through the official SDK (``pip install anthropic``).

    Two deliberate choices:

    * No temperature. Current Claude models reject sampling settings, so the
      spec's temperature 0 cannot be sent; run-meta.json records null.
    * No refusal fallback. It would let a second model answer, and the
      numbers would describe a model other than the one in run-meta.json.
    """

    temperature = None
    settings: dict[str, object] = {"max_tokens": 16_000}

    # List prices, US$ per million tokens (input, output).
    PRICES = {
        "claude-fable-5-2": (8.00, 40.00),
        "claude-opus-5-5": (4.00, 20.00),
        "claude-sonnet-5-5": (2.00, 10.00),
        "claude-haiku-5-5": (0.10, 0.50),
    }
    PRICES_AS_OF = "2026-11-03"

    HINTS = {
        400: "check EVAL_MODEL and the account's credit",
        401: "check the sign-in or API key",
        402: "check the account's billing",
        403: "check the sign-in or API key",
        404: "check EVAL_MODEL",
    }

    def __init__(self, model: str):
        try:
            import anthropic
        except ImportError:
            raise ProviderRejected(
                "the anthropic package is missing (pip install anthropic)"
            ) from None
        self._sdk = anthropic
        self._model = model
        self.price = self.PRICES.get(model)
        self.price_basis = (
            f"estimate from list prices of {self.PRICES_AS_OF}" if self.price else None
        )
        try:
            # The runner does the retrying, so that it can count it.
            self._client = anthropic.Anthropic(max_retries=0, timeout=300.0)
        except Exception as exc:
            raise ProviderRejected(type(exc).__name__) from None

    def call_model(
        self, system: str, user: str, answer_schema: dict | None = None
    ) -> Reply:
        extra = {}
        if answer_schema is not None:
            answer_format = {"type": "json_schema", "schema": answer_schema}
            extra["output_config"] = {"format": answer_format}
        try:
            message = self._client.messages.create(
                model=self._model,
                max_tokens=self.settings["max_tokens"],
                system=system,
                messages=[{"role": "user", "content": user}],
                **extra,
            )
        except self._sdk.APIConnectionError as exc:
            raise CallFailed(type(exc).__name__) from None
        except self._sdk.APIStatusError as exc:
            status = exc.status_code
            if status in (408, 409, 429) or status >= 500:
                raise CallFailed(f"HTTP {status}") from None
            hint = self.HINTS.get(status)
            raise ProviderRejected(
                f"HTTP {status} ({hint})" if hint else f"HTTP {status}"
            ) from None
        except Exception as exc:
            # Raised before anything is sent: mostly, nobody is signed in.
            raise ProviderRejected(
                f"{type(exc).__name__} (check the sign-in or API key)"
            ) from None

        # Anything but end_turn is not a whole answer: refusal, max_tokens, ...
        stop = message.stop_reason
        return Reply(
            text="".join(b.text for b in message.content if b.type == "text"),
            model_version=message.model,
            input_tokens=message.usage.input_tokens,
            output_tokens=message.usage.output_tokens,
            problem=None if stop == "end_turn" else f"stopped early: {stop}",
        )


PROVIDERS: dict[str, Callable[[str], Provider]] = {
    "offline": OfflineProvider,
    "anthropic": AnthropicProvider,
}


def make_provider(name: str, model: str) -> Provider:
    if name not in PROVIDERS:
        raise ProviderRejected(
            f"EVAL_PROVIDER {name!r} is not one of {sorted(PROVIDERS)}"
        )
    return PROVIDERS[name](model)

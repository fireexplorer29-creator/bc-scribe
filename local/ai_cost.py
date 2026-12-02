"""Conservative cost accounting in integer microdollars.

Pricing must be explicitly configured from verified standard API rates.
No cached-input discount is assumed. This is not a provider billing cap.
"""
from decimal import Decimal, InvalidOperation
import os

def rate(name):
    try:
        value = Decimal(os.environ[name])
        if not value.is_finite() or value <= 0 or value > 1000:
            raise ValueError("Invalid rate")
        return value
    except (KeyError, InvalidOperation, ValueError):
        raise ValueError("Missing or invalid pricing configuration: " + name) from None

class Pricing:
    def __init__(self, model):
        if model != "gpt-6-luna" or os.getenv("AI_PRICED_MODEL") != model:
            raise ValueError("Model pricing not explicitly configured")
        self.input_rate = rate("AI_INPUT_USD_PER_MILLION")
        self.output_rate = rate("AI_OUTPUT_USD_PER_MILLION")
        # Charge all input at the configured worst-case rate; no discounts.
        self.input_rate = max(self.input_rate, rate("AI_MAX_INPUT_USD_PER_MILLION"))

    def cost(self, input_tokens, output_tokens):
        if any(type(n) is not int or n < 0 for n in (input_tokens, output_tokens)):
            raise ValueError("Invalid token usage")
        from decimal import ROUND_CEILING
        return int((input_tokens * self.input_rate +
                    output_tokens * self.output_rate).to_integral_value(rounding=ROUND_CEILING))

    def actual(self, usage):
        if usage is None:
            raise ValueError("Missing usage; retain reservation")
        return self.cost(usage.input_tokens, usage.output_tokens)

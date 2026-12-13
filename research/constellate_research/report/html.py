"""Self-contained HTML report (inline PNG figures). Aggregate results only; no participant identifiers."""
from __future__ import annotations

import base64
import io

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import pandas as pd  # noqa: E402

DISCLAIMER = ("Research use only. These are statistical markers estimated on a public research dataset, "
              "not a diagnosis and not clinically validated. Clinicians make all clinical decisions.")

CSS = """body{font:15px/1.5 -apple-system,Helvetica,Arial,sans-serif;color:#172140;max-width:1080px;margin:32px auto;padding:0 24px}
h1{font-family:Georgia,serif;font-weight:600}h2{margin-top:36px;border-bottom:1px solid #ddd;padding-bottom:4px}
table{border-collapse:collapse;margin:10px 0;font-size:13px}td,th{border:1px solid #ddd;padding:4px 8px;text-align:right}
th{background:#f4f3ef}td:first-child,th:first-child{text-align:left}.warn{background:#fff6e0;border:1px solid #e8c766;padding:10px 14px;border-radius:6px}
.note{color:#5b6478;font-size:13px}.card{border:1px solid #ddd;border-radius:8px;padding:12px 16px;margin:10px 0}img{max-width:100%}"""


def fig_png(fig) -> str:
    buf = io.BytesIO()
    fig.savefig(buf, format="png", dpi=130, bbox_inches="tight")
    plt.close(fig)
    return f'<img src="data:image/png;base64,{base64.b64encode(buf.getvalue()).decode()}">'


def table(df: pd.DataFrame, floatfmt: str = "{:.3f}") -> str:
    return df.to_html(index=False, float_format=lambda v: floatfmt.format(v), border=0, na_rep="—")


def page(title: str, sections: list[tuple[str, str]]) -> str:
    body = "".join(f"<h2>{h}</h2>{c}" if h else c for h, c in sections)
    return (f"<!doctype html><meta charset=utf-8><title>{title}</title><style>{CSS}</style>"
            f"<h1>{title}</h1><p class=warn><b>{DISCLAIMER}</b></p>{body}")

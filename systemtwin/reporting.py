"""Generate a reproducible PDF from an explicitly supplied simulation request."""
from io import BytesIO
from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import simpleSplit

def render_report(payload, result, baseline):
    buf = BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    w, h = A4
    ink, gray, green, amber = map(HexColor, ("#18231e", "#647068", "#387957", "#b36028"))
    def clean(value):
        return str(value).encode("latin-1", "replace").decode("latin-1")
    def text(x, y, value, size=10, color=ink, bold=False):
        c.setFont("Helvetica-Bold" if bold else "Helvetica", size)
        c.setFillColor(color)
        c.drawString(x,y,clean(value))
    def header():
        c.setFillColor(ink)
        c.rect(0,h-104,w,104,fill=1,stroke=0)
        text(42,h-41,"SYSTEMTWIN / REHEARSAL REPORT",10,HexColor("#c7eb92"),True)
        text(42,h-69,payload.topology.name,22,HexColor("#ffffff"),True)
        text(42,h-88,f"{payload.scenario.upper()}  |  {payload.traffic:,} req/s  |  {payload.duration}s  |  deterministic-v1",9,HexColor("#c7d1ca"))
    def footer():
        text(42,34,"Modelled data only. No connection to production telemetry.",9,gray)
        c.showPage()
    c.setTitle("SystemTwin - Rehearsal report")
    c.setAuthor("SystemTwin")
    header()
    s=result["summary"]
    metrics=[("AVERAGE SUCCESS",f'{s["availability"]:.2f}%'),("PEAK LATENCY",f'{s["peak_latency_ms"]:,} ms'),("FAILED REQUESTS",f'{s["failed_requests"]:,}'),("AFFECTED",str(s["affected_services"]))]
    for i,(label,value) in enumerate(metrics):
        x=42+i*(w-84)/4
        text(x,h-136,label,8,gray,True)
        text(x,h-160,value,17,ink,True)
    text(42,h-191,"REQUEST SUCCESS THROUGH TIME",11,ink,True)
    x0,y0,pw,ph=56,h-338,w-112,122
    for value in (0,25,50,75,100):
        y=y0+ph*value/100
        c.setStrokeColor(HexColor("#d8e0da"));c.line(x0,y,x0+pw,y)
        text(25,y-3,f"{value}%",8,gray)
    for trace,color in ((baseline["frames"],gray),(result["frames"],green)):
        c.setStrokeColor(color);c.setLineWidth(1.7)
        path=c.beginPath()
        for i,f in enumerate(trace):
            x=x0+pw*i/(len(trace)-1);y=y0+ph*f["availability"]/100
            (path.moveTo if i==0 else path.lineTo)(x,y)
        c.drawPath(path)
    text(x0,y0-15,"0s",8,gray);text(x0+pw-25,y0-15,f"{payload.duration}s",8,gray)
    text(42,y0-40,"Baseline",9,gray);text(103,y0-40,"Scenario",9,green,True)
    y=y0-72
    text(42,y,"SYSTEM ASSESSMENT",11,ink,True);y-=20
    text(42,y,f"Baseline success {baseline['summary']['availability']:.2f}% | Worst {s['worst_availability']:.2f}% at {s['worst_time']}s",10);y-=22
    text(42,y,f"{len(payload.topology.services)} services | {len(payload.topology.edges)} links | Illustrative cost ${s['cost_per_hour']:.3f}/hr",10);y-=32
    for b in s["bottlenecks"]:
        if y<115:
            footer();header();y=h-140
        text(42,y,f"{b['name']} / {b['reason']}",11,amber,True);y-=16
        for line in simpleSplit(clean(b["recommendation"]), "Helvetica",10,w-84):
            text(42,y,line,10);y-=14
        y-=9
    if not s["bottlenecks"]:
        text(42,y,"No local saturation or injected outages detected in this model.",10,green);y-=24
    if y<90:
        footer();header();y=h-140
    text(42,y,"LIMITATIONS",9,gray,True);y-=14
    for line in simpleSplit("Deterministic capacity and dependency model; results are not empirical SLA forecasts. Cost uses fixed illustrative rates.","Helvetica",9,w-84):
        text(42,y,line,9,gray);y-=12
    footer();c.save()
    return buf.getvalue()

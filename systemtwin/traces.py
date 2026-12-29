"""Import OTLP JSON trace exports into a bounded, editable simulation graph.

Only service.name, span IDs, timestamps and error status are read. No span
attributes, log payloads, credentials or trace identifiers are stored.
"""
from collections import Counter, defaultdict, deque
from math import ceil
from statistics import median
from .simulator import Topology

MAX_SPANS = 2500

def percentile(values, p):
    ordered = sorted(values)
    return round(ordered[max(0,ceil(len(ordered)*p)-1)],2) if ordered else None

def list_field(obj, key):
    value = obj.get(key, [])
    if not isinstance(value,list):
        raise ValueError(f"{key} must be an array.")
    return value

def sample_export():
    """Fictional four-service example, built from six correlated trace trees."""
    groups = defaultdict(list)
    for i in range(6):
        trace = f"{i+1:032x}"
        start = 1700000000000000000+i*150000000
        for j,(service,parent,offset,duration) in enumerate([
            ("Storefront",None,0,95+i*3),("Checkout",0,4,78+i*3),
            ("Inventory",1,12,18+i),("Payments",1,35,34+i*4),
        ]):
            groups[service].append({"traceId":trace,"spanId":f"{i*10+j+1:016x}",
              "parentSpanId":f"{i*10+parent+1:016x}" if parent is not None else "",
              "startTimeUnixNano":str(start+offset*1000000),"endTimeUnixNano":str(start+(offset+duration)*1000000),
              "status":{"code":2 if service=="Payments" and i==5 else 1}})
    return {"resourceSpans":[{"resource":{"attributes":[{"key":"service.name","value":{"stringValue":name}}]},
       "scopeSpans":[{"spans":spans}]} for name,spans in groups.items()]}

def import_export(document: dict):
    if not isinstance(document,dict): raise ValueError("Expected an OTLP JSON object.")
    spans = {}
    for group in list_field(document,"resourceSpans"):
        if not isinstance(group,dict): raise ValueError("Invalid resource span.")
        resource=group.get("resource",{})
        if not isinstance(resource,dict): raise ValueError("Invalid resource.")
        names=[a.get("value",{}).get("stringValue") for a in list_field(resource,"attributes") if isinstance(a,dict) and a.get("key")=="service.name" and isinstance(a.get("value"),dict)]
        name=next((a.strip() for a in names if isinstance(a,str) and a.strip()),None)
        if not name: raise ValueError("Every resource needs service.name.")
        if len(name)>120: raise ValueError("Service name exceeds 120 characters.")
        for scope in list_field(group,"scopeSpans"):
            if not isinstance(scope,dict): raise ValueError("Invalid scope span.")
            for span in list_field(scope,"spans"):
                if len(spans)>=MAX_SPANS: raise ValueError("Trace export exceeds 2,500 spans.")
                if not isinstance(span,dict): raise ValueError("Invalid span.")
                trace, sid, parent = span.get("traceId"),span.get("spanId"),span.get("parentSpanId","")
                if not isinstance(trace,str) or not trace or len(trace)>64 or not isinstance(sid,str) or not sid or len(sid)>64 or not isinstance(parent,str) or len(parent)>64:
                    raise ValueError("Each span requires valid trace, span and parent identifiers.")
                key=(trace,sid)
                if key in spans: raise ValueError("Duplicate trace/span ID.")
                def timestamp(value):
                    if isinstance(value,bool) or not isinstance(value,(int,str)) or len(str(value))>22: raise ValueError("Invalid timestamp.")
                    return int(value)
                try:
                    start,end=timestamp(span.get("startTimeUnixNano")),timestamp(span.get("endTimeUnixNano"))
                except (ValueError,TypeError): raise ValueError("Each span requires valid nanosecond timestamps.")
                if start<0 or end<start: raise ValueError("Span end must follow start.")
                status=span.get("status",{})
                error=isinstance(status,dict) and status.get("code") in (2,"STATUS_CODE_ERROR","2")
                spans[key]={"name":name,"parent":(trace,parent) if parent else None,"start":start,"end":end,"error":error}
    if not spans: raise ValueError("The export contains no spans.")
    names=sorted({s["name"] for s in spans.values()})
    if len(names)>16: raise ValueError("The simulator supports at most 16 services. Filter the trace export first.")
    counts=Counter(s["name"] for s in spans.values())
    durations=defaultdict(list); errors=Counter(); edge_parents=defaultdict(set); children=defaultdict(list); missing=0
    for key,s in spans.items():
        durations[s["name"]].append((s["end"]-s["start"])/1e6)
        errors[s["name"]]+=int(s["error"])
        parent=spans.get(s["parent"])
        if s["parent"] and not parent: missing+=1
        if parent:
            children[s["parent"]].append((s["start"],s["end"]))
            if parent["name"]!=s["name"]:
                edge_parents[(parent["name"],s["name"])].add(s["parent"])
    # Approximate exclusive span duration from the union of overlapping immediate children.
    exclusive=defaultdict(list)
    for key,s in spans.items():
        intervals=sorted((max(a,s["start"]),min(b,s["end"])) for a,b in children[key] if max(a,s["start"])<min(b,s["end"]))
        covered=0; cursor=s["start"]
        for a,b in intervals:
            if b>cursor:
                covered+=b-max(a,cursor)
                cursor=b
        exclusive[s["name"]].append(max(0,s["end"]-s["start"]-covered)/1e6)
    if len(edge_parents)>48: raise ValueError("Too many distinct dependencies; limit the trace export to 48 links.")
    incoming=Counter(b for a,b in edge_parents); graph=defaultdict(list)
    for a,b in edge_parents: graph[a].append(b)
    roots=sorted(n for n in names if not incoming[n])
    queue=deque(roots); depth={n:0 for n in roots}; visited=0
    while queue:
        node=queue.popleft();visited+=1
        for target in graph[node]:
            depth[target]=max(depth.get(target,0),depth[node]+1)
            incoming[target]-=1
            if not incoming[target]: queue.append(target)
    if visited!=len(names): raise ValueError("The observed service graph contains a dependency cycle. Filter/restructure traces for the current acyclic simulator.")
    if len(roots)!=1: raise ValueError("The trace export has multiple independent entry services. Filter it to a single connected request path.")
    ids={name:f"trace-{i+1}" for i,name in enumerate(names)}
    levels=defaultdict(list)
    for name in names: levels[depth[name]].append(name)
    services=[]; observations=[]
    for name in names:
        level=depth[name]; siblings=levels[level]; index=siblings.index(name)
        base=max(1,min(2000,round(median(exclusive[name]))))
        services.append({"id":ids[name],"name":name[:36],"kind":"gateway" if name==roots[0] else "service","replicas":2,"capacity":160,"latency":base,
            "x":.05+.9*level/max(1,max(depth.values())),"y":.5 if len(siblings)==1 else .08+.84*index/(len(siblings)-1)})
        observations.append({"service":name,"spans":counts[name],"errors":errors[name],"p50_ms":percentile(durations[name],.5),"p95_ms":percentile(durations[name],.95),"estimated_local_ms":base})
    edges=[{"source":ids[a],"target":ids[b],"fraction":round(len(parents)/counts[a],4)} for (a,b),parents in sorted(edge_parents.items())]
    topology=Topology.model_validate({"name":"Imported trace model","entry":ids[roots[0]],"services":services,"edges":edges})
    return {"topology":topology.model_dump(),"observations":observations,"span_count":len(spans),"trace_count":len({key[0] for key in spans}),"missing_parents":missing,
      "assumptions":["Span durations and errors are observations, not a production health guarantee.",
        "Local latency uses child-subtracted median duration (approximation).", "Capacity 160 requests/s per replica and 2 replicas are editable assumptions, not measured capacity.",
        "Dependency fraction is the fraction of observed parent spans with at least one child in the target service. Sampling and retries can bias the model.",
        "The model requires a single entry and acyclic service dependencies. Raw trace payloads are not stored by this endpoint."]}

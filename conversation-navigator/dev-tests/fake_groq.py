import json,re
from http.server import BaseHTTPRequestHandler,HTTPServer
class H(BaseHTTPRequestHandler):
    def do_POST(s):
        body=json.loads(s.rfile.read(int(s.headers['content-length'])))
        user=body['messages'][1]['content']
        ids=re.findall(r"### \[(\w+)\]",user)
        outline=user.split("QUESTION/ANSWER PAIRS")[0]
        if "- Binary Search" in outline:
            topics=[{"title":"binary search","questions":ids}]
        else:
            half=max(len(ids)//2,1)
            topics=[{"title":"Binary Search","questions":ids[:half]}]
            if ids[half:]: topics.append({"title":"Python Decorators","questions":ids[half:]+["bogus"]})
        out={"choices":[{"message":{"content":json.dumps({"topics":topics,"question_titles":{i:"Q "+i for i in ids}})}}]}
        d=json.dumps(out).encode()
        s.send_response(200);s.send_header('content-type','application/json');s.end_headers();s.wfile.write(d)
    def log_message(*a):pass
HTTPServer(('127.0.0.1',9001),H).serve_forever()

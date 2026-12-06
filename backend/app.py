from fastapi import FastAPI


app = FastAPI(title="CAMEO")


@app.get("/health")
def health():
    return {"status": "ok"}

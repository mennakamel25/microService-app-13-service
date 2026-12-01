import os

bind = f"0.0.0.0:{os.getenv('PORT', '8089')}"
workers = int(os.getenv("GUNICORN_WORKERS", "2"))
threads = int(os.getenv("GUNICORN_THREADS", "4"))
timeout = 30
graceful_timeout = 20
accesslog = None  # the app writes its own JSON access log

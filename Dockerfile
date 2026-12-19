FROM python:3.12-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 LUMORA_ENV=production
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
COPY views ./views
COPY public ./public
COPY run.py .
# Mount a persistent volume here, or accounts and chats are lost whenever the container is replaced.
VOLUME /app/data
EXPOSE 3000
CMD ["python", "run.py"]

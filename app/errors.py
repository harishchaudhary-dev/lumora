class ApiError(Exception):
    """An error that is sent to the browser as {"error": message} with the given HTTP status."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message, self.status = message, status

"""Switch for the development-only tools."""
import os


def dev_reset_enabled():
    return os.getenv('APP_ENV') == 'development'

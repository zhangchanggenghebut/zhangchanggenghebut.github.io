"""Website equipment IDs shared with the server-side calendar configuration."""

import os

DEVICE_IDS = ("weak-field", "sps", "evico", "rotating", "nanomoke", "vibrometer", "ppms")


def configured_devices():
    """Select one device for a private pilot, otherwise require a full production map."""
    device = os.environ.get("BOOKING_PILOT_DEVICE")
    if device is None:
        return DEVICE_IDS
    if device not in DEVICE_IDS:
        raise ValueError("BOOKING_PILOT_DEVICE must name one known instrument.")
    return (device,)

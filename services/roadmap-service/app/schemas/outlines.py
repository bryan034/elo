"""Request contracts for user-editable roadmap outlines."""
from .base import Mutation
from .roadmap import Outline

class EditOutline(Mutation):
    outline:Outline

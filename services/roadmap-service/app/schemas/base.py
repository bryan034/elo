from typing import Annotated, ClassVar
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field, PrivateAttr, StringConstraints
from elo_shared.salvage import keep_valid_items

Text=Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=4000)]
class Contract(BaseModel): model_config=ConfigDict(extra='forbid')
class Salvageable(Contract):
    """Model output that keeps its valid list items when the rest of a rejected output is usable."""
    salvageable:ClassVar[tuple[str,...]]=()
    _left_out:dict[str,list]=PrivateAttr(default_factory=dict)
    @classmethod
    def salvage_json(cls,content):
        kept,dropped=keep_valid_items(cls,content,cls.salvageable)
        if kept is not None:kept._left_out=dropped
        return kept
    @property
    def left_out(self):
        """Raw list items dropped from a rejected output, by field."""
        return self._left_out
class Mutation(Contract):
    expected_version:int=Field(strict=True,ge=0)
    mutation_id:UUID

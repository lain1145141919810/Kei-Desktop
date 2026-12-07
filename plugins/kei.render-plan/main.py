"""A renderer needs no process of its own: plan.html does all the drawing through the Render API (docs/sdk/RENDER.md).
A renderer that drives an outside program (Blender, a game engine) would register actions here and talk to it."""


def initialize(_context):
    pass


def terminate(_context):
    pass

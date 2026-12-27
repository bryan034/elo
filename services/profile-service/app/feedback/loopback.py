"""Publish the private demo on loopback without giving the console an outbound network."""
import asyncio


async def copy(reader, writer):
    while chunk := await reader.read(16384):
        writer.write(chunk)
        await writer.drain()
    writer.write_eof()


async def forward(browser, reply):
    console = None
    try:
        async with asyncio.timeout(65):
            response, console = await asyncio.open_connection('console', 8787)
            await asyncio.gather(copy(browser, console), copy(response, reply))
    except (OSError, TimeoutError):
        pass
    finally:
        if console:
            console.close()
        reply.close()


async def serve():
    async with await asyncio.start_server(forward, '0.0.0.0', 8787) as server:
        await server.serve_forever()


if __name__ == '__main__':
    asyncio.run(serve())

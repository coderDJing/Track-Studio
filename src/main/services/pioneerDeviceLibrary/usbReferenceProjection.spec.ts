import { describe, expect, it } from 'vitest'
import type { UsbCatalog } from './usbCatalog'
import { emptyUsbCatalog } from './usbImportCatalog'
import { deviceReferenceView } from './usbReferenceProjection'
import { synchronizedCatalogs } from './usbReconcile'

function libraries() {
  const device = emptyUsbCatalog()
  device.artist = [{ artist_id: 1, name: 'Artist' }]
  device.album = [{ album_id: 2, artist_id: 1, name: 'Album' }]
  device.image = [{ image_id: 3, path: '/PIONEER/Artwork/123/a42.jpg' }]
  device.content = [1, 2].map((id) => ({
    content_id: id,
    path: '/Contents/' + id + '.mp3',
    masterDbId: 50,
    masterContentId: 100 + id,
    artist_id_artist: 1,
    artist_id_composer: 1,
    album_id: 2,
    image_id: 3,
    rating: 1
  }))
  device.property[0].numberOfContents = 2
  const one = structuredClone(device)
  one.artist.push({ artist_id: 10, name: 'Artist' })
  one.album.push({ album_id: 20, artist_id: 10, name: 'Album' })
  one.image.push({ image_id: 30, path: '/PIONEER/Artwork/123/b42.jpg' })
  one.content = one.content.map((r) => ({
    ...r,
    artist_id_artist: 10,
    artist_id_composer: 10,
    album_id: 20,
    image_id: 30
  }))
  return { device, one }
}

function overlappingCollections() {
  const device = emptyUsbCatalog()
  device.artist = [{ artist_id: 1, name: 'Artist' }]
  device.album = [
    { album_id: 1, artist_id: 1, name: 'Album' },
    { album_id: 2, artist_id: 0, name: 'Album' },
    { album_id: 3, artist_id: 0, name: 'Another' }
  ]
  device.content = ['first', 'first-1', 'next'].map((name, i) => ({
    content_id: i + 1,
    path: '/Contents/' + name + '.mp3',
    analysisDataFilePath: '/PIONEER/USBANLZ/' + i + '/ANLZ0000.DAT',
    masterDbId: i === 0 ? 50 : 51,
    masterContentId: i + 10,
    fileSize: 123,
    length: 10,
    artist_id_artist: 1,
    album_id: i + 1
  }))
  device.property[0].numberOfContents = 3
  const one = structuredClone(device)
  one.album.splice(1, 1)
  one.album[1].album_id = 2
  one.content[1].album_id = 1
  one.content[2].album_id = 2
  return { one, device }
}

describe('shared SQL albums on native reimport from another collection', () => {
  it('keeps references specific to each track and never writes Device Library IDs into SQL', () => {
    const { one, device } = overlappingCollections()
    const untouched = structuredClone(one)
    expect(deviceReferenceView(device, one)).toEqual(device)
    expect(synchronizedCatalogs(device, one)).toBe(true)
    const edited = structuredClone(one)
    edited.content[1].rating = 4
    expect(deviceReferenceView(device, edited, one).content[1]).toEqual({
      ...device.content[1],
      rating: 4
    })
    expect(one).toEqual(untouched)
    expect(edited.content[1].album_id).toBe(1)
    one.content.reverse()
    expect(synchronizedCatalogs(device, one)).toBe(true)
  })

  it('requires both the numbered copy and the entire run of matching allocations', () => {
    for (const [field, value] of Object.entries({
      path: '/Contents/unrelated.mp3',
      fileSize: 999,
      length: 99,
      masterDbId: 50,
      artist_id_artist: 0,
      analysisDataFilePath: ''
    })) {
      const { one, device } = overlappingCollections()
      device.content[1][field] = one.content[1][field] = value
      expect(synchronizedCatalogs(device, one)).toBe(false)
    }
    const { one, device } = overlappingCollections()
    one.album[1].name = 'different'
    expect(synchronizedCatalogs(device, one)).toBe(false)
    one.album[1].name = 'Another'
    device.album[2].album_id = device.content[2].album_id = 4
    expect(synchronizedCatalogs(device, one)).toBe(false)
  })

  it('rejects a changed association, a changed album and ID reuse during edits', () => {
    const { one, device } = overlappingCollections()
    const edited = structuredClone(one)
    edited.content[1].album_id = 2
    expect(() => deviceReferenceView(device, edited, one)).toThrow(/专辑引用/)
    edited.content[1].album_id = 1
    edited.album[1].name = 'Changed'
    expect(() => deviceReferenceView(device, edited, one)).toThrow(/发生变化/)
    edited.album[1].name = 'Another'
    edited.album.push({ album_id: 3, artist_id: 0, name: 'Occupied' })
    expect(() => deviceReferenceView(device, edited, one)).toThrow(/发生变化/)
  })
})

describe('matching duplicate dictionaries without rewriting OneLibrary', () => {
  it('projects independent native allocations on top of retained aliases in either row order', () => {
    const { device, one } = libraries()
    device.artist.push({ artist_id: 10, name: 'Added' })
    device.album.push({ album_id: 20, artist_id: 10, name: 'Second' })
    device.image.push({ image_id: 30, path: '/PIONEER/Artwork/00002/a30.jpg' })
    const added = {
      ...device.content[0],
      path: '/Contents/added.mp3',
      content_id: 3,
      masterContentId: 103,
      artist_id_artist: 10,
      artist_id_composer: 10,
      album_id: 20,
      image_id: 30
    }
    device.content.push(added)
    one.artist.push({ artist_id: 11, name: 'Added' })
    one.album.push({ album_id: 21, artist_id: 11, name: 'Second' })
    one.image.push({ image_id: 31, path: '/PIONEER/Artwork/00002/b31.jpg' })
    one.content.push({
      ...added,
      artist_id_artist: 11,
      artist_id_composer: 11,
      album_id: 21,
      image_id: 31
    })
    one.property[0].numberOfContents = device.property[0].numberOfContents = 3
    const original = structuredClone(one)
    expect(deviceReferenceView(device, one)).toEqual(device)
    expect(one).toEqual(original)
    one.content.reverse()
    expect(synchronizedCatalogs(device, one)).toBe(true)
    const broken = structuredClone(one)
    broken.image[2].path = '/PIONEER/Artwork/00002/b32.jpg'
    expect(synchronizedCatalogs(device, broken)).toBe(false)
    one.artist[2].name = 'Other'
    expect(synchronizedCatalogs(device, one)).toBe(false)
  })

  it('retains the unused artist and album at the end of a proven chain after deletion', () => {
    const { device, one } = libraries()
    device.artist.push({ artist_id: 10, name: 'Added' })
    device.album.push({ album_id: 20, artist_id: 10, name: 'Second' })
    one.artist.push({ artist_id: 11, name: 'Added' })
    one.album.push({ album_id: 21, artist_id: 11, name: 'Second' })
    const raw = structuredClone(one)
    expect(deviceReferenceView(device, one)).toEqual(device)
    expect(synchronizedCatalogs(device, one)).toBe(true)
    expect(one).toEqual(raw)
    one.artist.push({ artist_id: 12, name: 'Added' })
    expect(synchronizedCatalogs(device, one)).toBe(false)
    one.artist.pop()
    one.album[2].artist_id = 1
    expect(synchronizedCatalogs(device, one)).toBe(false)
    one.album[2].artist_id = 11
    one.artist[2].name = 'Other'
    expect(synchronizedCatalogs(device, one)).toBe(false)
  })

  it('uses an intact primary for an unused predecessor, never an unverified old name', () => {
    const { device, one } = libraries()
    device.artist.push({ artist_id: 10, name: 'New' })
    one.artist.push({ artist_id: 11, name: 'New' })
    device.content[0].artist_id_artist = 10
    one.content[0].artist_id_artist = 11
    for (const c of [device, one]) {
      c.content.pop()
      c.content[0].artist_id_composer = 0
      c.album = []
      c.content[0].album_id = 0
      c.property[0].numberOfContents = 1
    }
    expect(synchronizedCatalogs(device, one)).toBe(true)
    one.artist[0].name = 'Changed'
    expect(synchronizedCatalogs(device, one)).toBe(false)
  })

  it('requires a separate intact numbered cover chain when a previous SQL cover was deleted', () => {
    const { device, one } = libraries()
    for (const [id, left] of [
      [3, 30],
      [4, 31]
    ]) {
      device.image.push({ image_id: left, path: '/PIONEER/Artwork/00002/a' + left + '.jpg' })
      one.image.push({
        image_id: left + 10,
        path: '/PIONEER/Artwork/00003/b' + (left + 10) + '.jpg'
      })
      for (const c of [device, one]) {
        c.content.push({
          ...c.content[0],
          content_id: id,
          path: '/Contents/' + id + '.mp3',
          masterContentId: 100 + id,
          image_id: c === device ? left : left + 10
        })
        c.property[0].numberOfContents = id
      }
    }
    expect(deviceReferenceView(device, one)).toEqual(device)
    expect(synchronizedCatalogs(device, one)).toBe(true)
    one.image[3].path = '/PIONEER/Artwork/00003/b42.jpg'
    expect(synchronizedCatalogs(device, one)).toBe(false)
    one.image[3].image_id = 42
    one.content[3].image_id = 42
    expect(synchronizedCatalogs(device, one)).toBe(false)
  })

  it('checks both retained boundaries after all earlier overlapping covers are deleted', () => {
    const device = emptyUsbCatalog()
    const one = structuredClone(device)
    const cover = (image_id: number, name: string) => ({
      image_id,
      path: '/PIONEER/Artwork/00001/' + name + '.jpg'
    })
    for (const [id, alternate] of [
      [1, 2],
      [3, 8],
      [5, 4],
      [6, 9],
      [7, 10]
    ]) {
      device.image.push(cover(id, 'a' + id))
      if (id < 6) one.image.push(cover(id, 'a' + id))
      one.image.push(cover(alternate, 'b' + (id < 6 ? id : alternate)))
      for (const c of [device, one]) {
        c.content.push({
          content_id: id,
          path: '/Contents/' + id + '.mp3',
          masterDbId: 7,
          masterContentId: 100 + id,
          image_id: c === device ? id : alternate
        })
        c.property[0].numberOfContents = c.content.length
      }
    }
    const source = structuredClone(one)
    expect(synchronizedCatalogs(device, one)).toBe(true)
    expect(one).toEqual(source)
    for (const change of [
      (c: UsbCatalog) => {
        c.image.find((r) => r.image_id === 8)!.path = cover(8, 'b8').path
      },
      (c: UsbCatalog) => {
        c.image.find((r) => r.image_id === 5)!.path = cover(5, 'a4').path
      },
      (c: UsbCatalog) => {
        c.content[4].masterContentId = c.content[3].masterContentId
      },
      (c: UsbCatalog) => {
        c.image.push(cover(11, 'b11'))
      },
      (c: UsbCatalog) => {
        c.content[3].image_id = 10
        c.content[4].image_id = 9
      }
    ]) {
      const modified = structuredClone(one)
      change(modified)
      expect(synchronizedCatalogs(device, modified)).toBe(false)
    }
  })

  it('does not authorize unanchored aliases or conflicting uses of the same ID', () => {
    const { device, one } = libraries()
    one.content[1].artist_id_artist = 1
    expect(synchronizedCatalogs(device, one)).toBe(false)
    one.content[1].artist_id_artist = 10
    device.artist.push({ artist_id: 10, name: 'Artist' })
    expect(synchronizedCatalogs(device, one)).toBe(false)
    device.content[1].artist_id_artist = 10
    one.content[1].artist_id_artist = 1
    expect(synchronizedCatalogs(device, one)).toBe(false)
  })

  it('reconciles unique, backed references without making the projection persistent', () => {
    const { device, one } = libraries()
    const raw = structuredClone(one)
    const view = deviceReferenceView(device, one)
    expect(view).toEqual(device)
    expect(synchronizedCatalogs(device, one)).toBe(true)
    expect(one).toEqual(raw)
    const edited = structuredClone(one)
    edited.content[0].rating = 4
    const projected = deviceReferenceView(device, edited, one)
    expect(projected.content[0]).toEqual({ ...device.content[0], rating: 4 })
    expect(synchronizedCatalogs(device, edited)).toBe(false)
    expect(edited.content[0].artist_id_artist).toBe(10)
    expect(one).toEqual(raw)
  })

  it('does not link ambiguous, missing or different track identities', () => {
    for (const key of ['masterDbId', 'masterContentId', 'path']) {
      const { device, one } = libraries()
      one.content[0][key] = key === 'path' ? '/other' : 77
      expect(deviceReferenceView(device, one)).toBe(one)
      one.content[0][key] = device.content[0][key] = key === 'path' ? '' : 0
      expect(deviceReferenceView(device, one)).toBe(one)
    }
    const { device, one } = libraries()
    device.content[1].masterContentId = one.content[1].masterContentId = 101
    expect(deviceReferenceView(device, one)).toBe(one)
  })

  it('refuses many-to-one, missing primary, unrelated artwork and different album artists', () => {
    for (const mutate of [
      (c: UsbCatalog) => {
        c.artist.shift()
      },
      (c: UsbCatalog) => {
        c.album[0].name = 'Other'
      },
      (c: UsbCatalog) => {
        c.album[1].artist_id = 0
      },
      (c: UsbCatalog) => {
        c.image[1].path = '/PIONEER/Artwork/123/b43.jpg'
      },
      (c: UsbCatalog) => {
        c.image[1].path = '/PIONEER/Artwork/124/b42.jpg'
      },
      (c: UsbCatalog) => {
        c.artist.push({ artist_id: 11, name: 'Artist' })
        c.content[1].artist_id_composer = 11
      }
    ]) {
      const { device, one } = libraries()
      mutate(one)
      expect(deviceReferenceView(device, one)).toBe(one)
      expect(synchronizedCatalogs(device, one)).toBe(false)
    }
  })

  it('stops when a previously paired dictionary record changes or disappears', () => {
    const { device, one } = libraries()
    for (const table of ['artist', 'album', 'image']) {
      const edited = structuredClone(one)
      edited[table][1][table === 'image' ? 'path' : 'name'] = 'changed'
      expect(() => deviceReferenceView(device, edited, one)).toThrow(/发生变化/)
      edited[table].pop()
      expect(() => deviceReferenceView(device, edited, one)).toThrow(/发生变化/)
    }
  })
})
